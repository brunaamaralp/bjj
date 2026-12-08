/**
 * Autenticação do conector MCP (Claude) — tokens por academia, somente leitura.
 *
 * Env `NAVE_MCP_TOKENS`: JSON `{ "<token>": "<academyId>" }`.
 * Gere tokens longos e aleatórios (ex.: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
 * O token chega pelo header `Authorization: Bearer <token>` ou pelo caminho `/api/mcp/<token>`
 * (rewrite em vercel.json → `?route=mcp&token=`), porque nem todo cliente MCP permite header customizado.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

const MIN_TOKEN_LENGTH = 32;

function sha256(value) {
  return createHash('sha256').update(String(value), 'utf8').digest();
}

/**
 * @param {string | undefined} raw — conteúdo de NAVE_MCP_TOKENS
 * @returns {Array<{ hash: Buffer, academyId: string }>}
 */
export function parseMcpTokens(raw) {
  if (!raw || !String(raw).trim()) return [];
  let parsed;
  try {
    parsed = JSON.parse(String(raw));
  } catch {
    console.error('[mcp] NAVE_MCP_TOKENS não é JSON válido');
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const out = [];
  for (const [token, academyId] of Object.entries(parsed)) {
    const t = String(token || '').trim();
    const aid = String(academyId || '').trim();
    if (t.length < MIN_TOKEN_LENGTH || !aid) continue;
    out.push({ hash: sha256(t), academyId: aid });
  }
  return out;
}

/**
 * @param {import('http').IncomingMessage & { query?: Record<string, unknown> }} req
 * @returns {string}
 */
export function extractMcpToken(req) {
  const auth = String(req?.headers?.authorization || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) {
    const t = auth.slice(7).trim();
    if (t) return t;
  }
  const q = req?.query?.token;
  return String(Array.isArray(q) ? q[0] : q || '').trim();
}

/**
 * Resolve o token para a academia. Compara hashes em tempo constante.
 * @param {string} token
 * @param {Array<{ hash: Buffer, academyId: string }>} entries
 * @returns {string | null} academyId
 */
export function resolveAcademyForToken(token, entries) {
  if (!token || token.length < MIN_TOKEN_LENGTH) return null;
  const h = sha256(token);
  let found = null;
  for (const e of entries) {
    if (timingSafeEqual(h, e.hash) && !found) found = e.academyId;
  }
  return found;
}
