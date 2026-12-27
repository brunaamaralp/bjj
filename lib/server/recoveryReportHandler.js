/**
 * GET /api/reports?route=recovery&year=YYYY
 *
 * Lista de recuperação: experimentais sem matrícula no ano e ex-alunos.
 * Somente leitura. Mesmo hub de Relatórios (sem nova Serverless Function).
 * Telefone e responsável só para o dono da academia (mesma regra do export do funil).
 */
import { Query } from 'node-appwrite';
import { ensureAuth, ensureAcademyAccess, DB_ID, databases } from './academyAccess.js';
import { LEADS_COL, STUDENTS_COL, LEAD_EVENTS_COL } from './appwriteCollections.js';
import { buildRecoveryReport, redactRecoveryContacts } from '../recoveryReport.js';

const CONVERSATIONS_COL =
  process.env.VITE_APPWRITE_CONVERSATIONS_COLLECTION_ID ||
  process.env.APPWRITE_CONVERSATIONS_COLLECTION_ID ||
  '';

const PAGE_SIZE = 500;
const MAX_DOCS = 20_000;

const LEAD_SELECT = [
  '$id', '$createdAt', 'name', 'phone', 'phone_number', 'type', 'responsavel', 'parentName', 'turma',
  'status', 'scheduledDate', 'attended_at', 'missed_at', 'lostReason', 'last_contact_at',
  'last_whatsapp_activity_at', 'last_note_at',
];
const STUDENT_SELECT = [
  '$id', 'name', 'phone', 'type', 'responsavel', 'parentName', 'turma', 'student_status',
  'enrollmentDate', 'exit_date', 'exit_reason', 'emergencyPhone', 'attended_at',
];
const EVENT_SELECT = ['$id', '$createdAt', 'lead_id', 'type', 'text', 'at'];
const CONVERSATION_SELECT = ['$id', 'phone_number', 'lead_id', 'last_user_msg_at', 'updated_at'];

function json(res, status, body) {
  res.status(status).json(body);
}

async function listAll(collectionId, academyField, academyId, select) {
  if (!collectionId) return [];
  const out = [];
  let cursor = null;
  for (;;) {
    const queries = [Query.equal(academyField, academyId), Query.limit(PAGE_SIZE), Query.select(select)];
    if (cursor) queries.push(Query.cursorAfter(cursor));
    const page = await databases.listDocuments(DB_ID, collectionId, queries);
    out.push(...page.documents);
    if (page.documents.length < PAGE_SIZE || out.length >= MAX_DOCS) break;
    cursor = page.documents[page.documents.length - 1].$id;
  }
  return out;
}

function parseYear(raw, todayYmd) {
  const y = Number(String(raw || '').trim());
  const current = Number(todayYmd.slice(0, 4));
  return Number.isInteger(y) && y >= 2000 && y <= current + 1 ? y : current;
}

/** Data local do Brasil (UTC−3), para "mês corrente" não virar antes da hora. */
function brazilTodayYmd(now = new Date()) {
  return new Date(now.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Busca os dados da academia (exportado para testes/scripts). */
export async function loadRecoveryData(academyId) {
  const [leads, students, events, conversations] = await Promise.all([
    listAll(LEADS_COL, 'academyId', academyId, LEAD_SELECT),
    listAll(STUDENTS_COL, 'academyId', academyId, STUDENT_SELECT),
    listAll(LEAD_EVENTS_COL, 'academy_id', academyId, EVENT_SELECT).catch(() => []),
    listAll(CONVERSATIONS_COL, 'academy_id', academyId, CONVERSATION_SELECT).catch(() => []),
  ]);
  return { leads, students, events, conversations };
}

export default async function recoveryReportHandler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { ok: false, erro: 'Method Not Allowed' });

  const me = await ensureAuth(req, res);
  if (!me) return;
  const access = await ensureAcademyAccess(req, res, me);
  if (!access) return;

  if (!LEADS_COL || !STUDENTS_COL) {
    return json(res, 503, { ok: false, erro: 'Coleções de leads/alunos não configuradas' });
  }

  const { academyId, doc } = access;
  const todayYmd = brazilTodayYmd();
  const year = parseYear(req.query?.year, todayYmd);
  const isOwner = String(doc?.ownerId || '') === String(me?.$id || '');

  try {
    const { leads, students, events, conversations } = await loadRecoveryData(academyId);
    const report = buildRecoveryReport({ leads, students, events, conversations, year, todayYmd });
    const body = isOwner ? { ...report, contactsRedacted: false } : redactRecoveryContacts(report);
    return json(res, 200, { ok: true, ...body });
  } catch (e) {
    console.error('[recoveryReportHandler]', e?.message || e);
    return json(res, 500, { ok: false, erro: 'Não foi possível montar a lista de recuperação.' });
  }
}
