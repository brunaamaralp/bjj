/**
 * Conector MCP (Model Context Protocol) do Nave — transporte Streamable HTTP, sem estado, somente leitura.
 * Rota: `api/agent.js?route=mcp` (rewrites `/api/mcp` e `/api/mcp/:token` em vercel.json).
 * Não cria function nova (limite Vercel Hobby 12/12).
 */
import { Client, Databases } from 'node-appwrite';
import {
  ENDPOINT,
  PROJECT_ID,
  API_KEY,
  DB_ID,
  LEADS_COL,
  STUDENTS_COL,
  ACADEMIES_COL,
  LEAD_EVENTS_COL,
} from '../appwriteCollections.js';
import { extractMcpToken, parseMcpTokens, resolveAcademyForToken } from './mcpAuth.js';
import { findTool, listToolDescriptors, McpToolError } from './mcpTools.js';

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'nave', title: 'Nave CRM', version: '1.0.0' };
const INSTRUCTIONS =
  'Dados (somente leitura) do CRM Nave da academia: aulas experimentais, follow-ups pendentes e indicadores de conversão. ' +
  'Datas no formato AAAA-MM-DD, no fuso da academia. Responda ao usuário em português.';

const RPC = { PARSE: -32700, INVALID_REQUEST: -32600, METHOD_NOT_FOUND: -32601, INVALID_PARAMS: -32602, INTERNAL: -32603 };

let cachedDatabases = null;
function getDatabases() {
  if (cachedDatabases) return cachedDatabases;
  if (!PROJECT_ID || !API_KEY) return null;
  cachedDatabases = new Databases(new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(API_KEY));
  return cachedDatabases;
}

const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

function log(entry) {
  console.log(JSON.stringify({ scope: 'api/mcp', ...entry, ts: new Date().toISOString() }));
}

/**
 * Processa uma mensagem JSON-RPC. Retorna `null` para notificações (sem resposta).
 * @param {object} msg
 * @param {object} ctx — { academyId, databases, dbId, collections, now? }
 */
export async function handleRpcMessage(msg, ctx) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return rpcError(msg?.id, RPC.INVALID_REQUEST, 'Invalid Request');
  }
  const isNotification = msg.id === undefined || msg.id === null;
  if (isNotification) return null;

  const { id, method, params } = msg;
  switch (method) {
    case 'initialize': {
      const requested = String(params?.protocolVersion || '');
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : SUPPORTED_PROTOCOL_VERSIONS[0];
      return rpcResult(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return rpcResult(id, {});
    case 'tools/list':
      return rpcResult(id, { tools: listToolDescriptors() });
    case 'tools/call': {
      const tool = findTool(params?.name);
      if (!tool) return rpcError(id, RPC.INVALID_PARAMS, `Ferramenta desconhecida: ${params?.name}`);
      const started = Date.now();
      try {
        const data = await tool.run(params?.arguments || {}, ctx);
        log({ tool: tool.name, academyId: ctx.academyId, durationMs: Date.now() - started });
        return rpcResult(id, {
          content: [{ type: 'text', text: JSON.stringify(data) }],
          structuredContent: data,
          isError: false,
        });
      } catch (e) {
        const userFacing = e instanceof McpToolError;
        log({ tool: tool.name, academyId: ctx.academyId, error: e?.message, durationMs: Date.now() - started });
        return rpcResult(id, {
          content: [{ type: 'text', text: userFacing ? e.message : 'Erro ao consultar o Nave. Tente novamente.' }],
          isError: true,
        });
      }
    }
    default:
      return rpcError(id, RPC.METHOD_NOT_FOUND, `Method not found: ${method}`);
  }
}

export default async function mcpHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json(rpcError(null, RPC.INVALID_REQUEST, 'Use POST (Streamable HTTP, sem SSE).'));
  }

  const academyId = resolveAcademyForToken(extractMcpToken(req), parseMcpTokens(process.env.NAVE_MCP_TOKENS));
  if (!academyId) {
    // 403 (e não 401): o conector não usa OAuth. Um 401 faz o cliente MCP tentar descoberta/registro OAuth
    // e o usuário vê um erro de "registro no serviço de login" em vez de "token inválido".
    return res.status(403).json(rpcError(null, RPC.INVALID_REQUEST, 'Token do conector inválido ou ausente.'));
  }

  const databases = getDatabases();
  if (!databases || !DB_ID || !LEADS_COL) {
    return res.status(500).json(rpcError(null, RPC.INTERNAL, 'Appwrite não configurado no servidor.'));
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json(rpcError(null, RPC.PARSE, 'Parse error'));
    }
  }

  const ctx = {
    academyId,
    databases,
    dbId: DB_ID,
    collections: {
      leads: LEADS_COL,
      students: STUDENTS_COL,
      academies: ACADEMIES_COL,
      leadEvents: LEAD_EVENTS_COL,
    },
  };

  const batch = Array.isArray(body);
  const messages = batch ? body : [body];
  if (messages.length === 0) return res.status(400).json(rpcError(null, RPC.INVALID_REQUEST, 'Invalid Request'));

  const responses = [];
  for (const m of messages) {
    const r = await handleRpcMessage(m, ctx);
    if (r) responses.push(r);
  }

  if (responses.length === 0) return res.status(202).end();
  return res.status(200).json(batch ? responses : responses[0]);
}
