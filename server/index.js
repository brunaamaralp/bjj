import express from 'express';
import { Client, Databases, Permission, Role, Query, ID } from 'node-appwrite';
import { addLeadEventServer } from '../lib/server/leadEvents.js';
import {
  controlidTestHandler,
  controlidSaveConfigHandler,
  controlidSyncHandler,
  controlidRevokeHandler,
  controlidReleaseHandler,
  controlidMonitorHandler,
  controlidTestImageHandler,
  controlidAttendanceHandler,
  controlidSyncAllHandler,
} from '../lib/server/controlidHandlers.js';

const app = express();
app.use(express.json({ limit: '2mb' }));

const RELAY_SECRET = String(
  process.env.CONTROLID_RELAY_SECRET || process.env.INTERNAL_API_SECRET || ''
).trim();

function controlIdCors(req, res, next) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, x-academy-id, x-controlid-relay-secret'
  );
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
}

// Proxy reverso para o equipamento Control iD na rede local (browser + relay Vercel).
app.use('/controlid-proxy', controlIdCors);

app.post('/controlid-proxy', async (req, res) => {
  if (RELAY_SECRET) {
    const got = String(req.headers['x-controlid-relay-secret'] || '').trim();
    if (got !== RELAY_SECRET) {
      return res.status(401).json({ erro: 'Relay não autorizado' });
    }
  }

  const { ip, port, endpoint, body: deviceBody, contentType, rawBodyBase64 } = req.body || {};
  const devicePort = Number(port) > 0 ? Math.trunc(Number(port)) : 80;

  if (!ip || !endpoint) {
    return res.status(400).json({ erro: 'ip e endpoint são obrigatórios' });
  }

  const url = `http://${ip}:${devicePort}/${String(endpoint).replace(/^\//, '')}`;
  const headers = {};
  let body;
  if (rawBodyBase64) {
    headers['Content-Type'] = contentType || 'application/octet-stream';
    body = Buffer.from(String(rawBodyBase64), 'base64');
  } else {
    headers['Content-Type'] = contentType || 'application/json';
    body = JSON.stringify(deviceBody ?? {});
  }

  try {
    const deviceRes = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(35_000),
    });

    const ct = deviceRes.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const text = await deviceRes.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
      return res.status(deviceRes.status).json(data);
    }

    const buf = await deviceRes.arrayBuffer();
    if (ct) res.setHeader('Content-Type', ct);
    return res.status(deviceRes.status).send(Buffer.from(buf));
  } catch (err) {
    const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
    return res.status(502).json({
      erro: timedOut
        ? `Timeout ao conectar em ${ip}:${devicePort} — verifique IP/rede`
        : `Equipamento inacessível: ${err.message}`,
    });
  }
});

// API Control iD local (mesmos handlers do Vercel) — use VITE_CONTROLID_API_BASE=http://localhost:4000
app.use('/controlid', controlIdCors, express.json({ limit: '2mb' }));
app.post('/controlid/test', (req, res) => controlidTestHandler(req, res));
app.post('/controlid/save-config', (req, res) => controlidSaveConfigHandler(req, res));
app.post('/controlid/sync', (req, res) => controlidSyncHandler(req, res));
app.post('/controlid/revoke', (req, res) => controlidRevokeHandler(req, res));
app.post('/controlid/release', (req, res) => controlidReleaseHandler(req, res));
app.get('/controlid/monitor', (req, res) => controlidMonitorHandler(req, res));
app.post('/controlid/monitor', (req, res) => controlidMonitorHandler(req, res));
app.post('/controlid/test-image', (req, res) => controlidTestImageHandler(req, res));
app.get('/controlid/attendance', (req, res) => controlidAttendanceHandler(req, res));
app.post('/controlid/sync-all', (req, res) => controlidSyncAllHandler(req, res));

// Catraca Control iD em modo Push + Monitor (mesmos handlers do Vercel, para teste local).
async function catracaLocal(route, req, res) {
  const { catracaRouteHandler } = await import('../lib/server/catracaHandlers.js');
  req.query = { ...req.query, token: req.params.token, ...(req.params.tipo ? { tipo: req.params.tipo } : {}) };
  return catracaRouteHandler(req, res, route);
}
app.get('/api/catraca/:token/push', (req, res) => catracaLocal('catraca_push', req, res));
app.post('/api/catraca/:token/result', (req, res) => catracaLocal('catraca_result', req, res));
app.post('/api/catraca/:token/notifications/:tipo', (req, res) => catracaLocal('catraca_monitor', req, res));

const ENDPOINT = process.env.APPWRITE_ENDPOINT || process.env.VITE_APPWRITE_ENDPOINT || 'https://sfo.cloud.appwrite.io/v1';
const PROJECT_ID = process.env.APPWRITE_PROJECT_ID || process.env.VITE_APPWRITE_PROJECT || process.env.VITE_APPWRITE_PROJECT_ID || '';
const API_KEY = process.env.APPWRITE_API_KEY || '';
const DB_ID = process.env.VITE_APPWRITE_DATABASE_ID || process.env.APPWRITE_DATABASE_ID || '';
const LEADS_COL = process.env.VITE_APPWRITE_LEADS_COLLECTION_ID || process.env.APPWRITE_LEADS_COLLECTION_ID || '';
const ACADEMIES_COL = process.env.VITE_APPWRITE_ACADEMIES_COLLECTION_ID || process.env.APPWRITE_ACADEMIES_COLLECTION_ID || 'academies';
const TASKS_COL = process.env.VITE_APPWRITE_TASKS_COLLECTION_ID || process.env.APPWRITE_TASKS_COLLECTION_ID || '';


if (!PROJECT_ID || !API_KEY || !DB_ID || !LEADS_COL || !ACADEMIES_COL) {
  console.error('Config inválida. Defina APPWRITE_ENDPOINT, APPWRITE_API_KEY, PROJECT_ID, DB_ID, LEADS_COL e ACADEMIES_COL.');
  process.exit(1);
}

const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(API_KEY);
const databases = new Databases(client);

const ensureJsonBody = (req, res, next) => {
  if (!req.is('application/json')) return res.status(400).json({ sucesso: false, erro: 'Content-Type inválido' });
  if (!req.body || typeof req.body !== 'object') return res.status(400).json({ sucesso: false, erro: 'Body ausente' });
  next();
};

const toBoolSim = (v) => String(v || '').trim().toLowerCase() === 'sim';
const toContactType = (v) => (String(v || '').trim().toLowerCase() === 'aluno' ? 'student' : 'lead');

app.post('/webhook/whatsapp', ensureJsonBody, async (req, res) => {
  try {
    const b = req.body || {};
    const contato = b.contato || {};
    const classificacao = b.classificacao || {};
    const atendimento = b.atendimento || {};

    const telefone = String(contato.telefone || '').trim();
    const intencao = String(classificacao.intencao || '').trim();
    const prioridade = String(classificacao.prioridade || '').trim();
    if (!telefone || !intencao || !prioridade) {
      return res.status(400).json({ sucesso: false, erro: 'Campos obrigatórios ausentes' });
    }
    const academyId = String(req.headers['x-academy-id'] || req.query?.academyId || '').trim();
    if (!academyId) {
      return res.status(400).json({ sucesso: false, erro: 'academyId ausente' });
    }

    let existing = null;
    try {
      const list = await databases.listDocuments(DB_ID, LEADS_COL, [
        Query.equal('phone', [telefone]),
        Query.equal('academyId', [academyId]),
        Query.limit(1),
      ]);
      existing = list.documents && list.documents[0] ? list.documents[0] : null;
    } catch (e) { void e; }

    const msgEvent = {
      type: 'whatsapp',
      phone: telefone,
      original: String(atendimento.mensagem_original || ''),
      at: String(atendimento.data_hora || new Date().toISOString()),
      intent: intencao,
      tipoContato: String(classificacao.tipo_contato || ''),
      prioridade: prioridade,
      leadQuente: String(classificacao.lead_quente || ''),
      precisaHumano: String(atendimento.precisa_resposta_humana || ''),
      sugerirFollowup: String(atendimento.sugerir_followup || '')
    };
    const contactType = toContactType(classificacao.tipo_contato);

    if (existing) {
      const atIso = String(atendimento.data_hora || new Date().toISOString());
      const payload = {
        contact_type: contactType,
        last_whatsapp_activity_at: new Date().toISOString()
      };
      if (toBoolSim(classificacao.lead_quente)) payload.whatsapp_lead_quente = 'sim';
      if (toBoolSim(atendimento.precisa_resposta_humana)) payload.need_human = true;
      const up = await databases.updateDocument(DB_ID, LEADS_COL, existing.$id, payload);
      await addLeadEventServer({
        academyId: academyId,
        leadId: existing.$id,
        type: 'whatsapp',
        text: String(atendimento.mensagem_original || '').slice(0, 1000),
        at: atIso,
        createdBy: 'system',
        payloadJson: msgEvent
      });
      if (toBoolSim(atendimento.precisa_resposta_humana)) {
        try {
          if (TASKS_COL) {
            await databases.createDocument(DB_ID, TASKS_COL, ID.unique(), {
              leadId: up.$id,
              title: 'Responder WhatsApp',
              status: 'open',
              createdAt: new Date().toISOString()
            }, [
              Permission.read(Role.users()),
              Permission.update(Role.users()),
              Permission.delete(Role.users()),
            ]);
          }
        } catch (e) { void e; }
      }
      return res.status(200).json({ sucesso: true, id: up.$id });
    }

    const nowIso = new Date().toISOString();
    const created = await databases.createDocument(DB_ID, LEADS_COL, ID.unique(), {
      name: String(contato.nome || '').trim() || telefone,
      phone: telefone,
      contact_type: contactType,
      type: 'Adulto',
      origin: 'WhatsApp',
      status: 'Novo',
      scheduledDate: '',
      scheduledTime: '',
      parentName: '',
      age: '',
      pipeline_stage: 'Novo',
      status_changed_at: nowIso,
      pipeline_stage_changed_at: nowIso,
      last_whatsapp_activity_at: nowIso,
      academyId: academyId
    }, [
      Permission.read(Role.users()),
      Permission.update(Role.users()),
      Permission.delete(Role.users()),
    ]);
    await addLeadEventServer({
      academyId: academyId,
      leadId: created.$id,
      type: 'whatsapp',
      text: String(atendimento.mensagem_original || '').slice(0, 1000),
      at: String(atendimento.data_hora || nowIso),
      createdBy: 'system',
      payloadJson: msgEvent
    });
    if (toBoolSim(atendimento.precisa_resposta_humana)) {
      try {
        if (TASKS_COL) {
          await databases.createDocument(DB_ID, TASKS_COL, ID.unique(), {
            leadId: created.$id,
            title: 'Responder WhatsApp',
            status: 'open',
            createdAt: new Date().toISOString()
          }, [
            Permission.read(Role.users()),
            Permission.update(Role.users()),
            Permission.delete(Role.users()),
          ]);
        }
      } catch (e) { void e; }
    }
    return res.status(200).json({ sucesso: true, id: created.$id });
  } catch (e) {
    return res.status(500).json({ sucesso: false, erro: e.message || 'Erro interno' });
  }
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  process.stdout.write(`Webhook server on :${PORT}\n`);
});
