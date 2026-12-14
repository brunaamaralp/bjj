/**
 * GET /api/reports?route=attendance-retention
 *
 * Agrega frequência da academia: contadores por status e lista de alunos em risco.
 * Dados analíticos — mesmo hub de Relatórios (`light`, `audit-feed`, etc.).
 */
import { Query } from 'node-appwrite';
import { listStaffProfileIds } from './staffProfileIds.js';
import { ensureAuth, ensureAcademyAccess, DB_ID, databases } from './academyAccess.js';
import {
  ATTENDANCE_RETENTION_LOOKBACK_DAYS,
  aggregateCheckinsInWindowByStudent,
  aggregateLastCheckinByStudent,
  buildWeeklyGoalsContext,
  isRetentionEligibleStudent,
  summarizeAttendanceRetention,
} from '../attendanceRetentionCore.js';
import { mergeFinanceConfigFromAcademyDoc } from '../../src/lib/financeConfigStorage.js';
import { listAcademyClassDocs } from './academyClasses.js';
import { mapAppwriteDocToStudent } from '../../src/lib/mapAppwriteStudentDoc.js';
import { STUDENT_STATUS } from '../../src/lib/studentStatus.js';
import { isFreezeActive, toYmd, addDays } from '../planFreezeCore.js';

function collectStudentFilterOptions(students) {
  const turmas = new Set();
  const belts = new Set();
  for (const s of students) {
    const t = String(s.turma || s.className || '').trim();
    const b = String(s.belt || '').trim();
    if (t) turmas.add(t);
    if (b) belts.add(b);
  }
  const sortPt = (a, b) => a.localeCompare(b, 'pt-BR');
  return {
    turmas: [...turmas].sort(sortPt),
    belts: [...belts].sort(sortPt),
  };
}

const STUDENTS_COL =
  process.env.VITE_APPWRITE_STUDENTS_COLLECTION_ID || process.env.APPWRITE_STUDENTS_COLLECTION_ID || '';
const ATTENDANCE_COL =
  process.env.VITE_APPWRITE_ATTENDANCE_COL_ID || process.env.APPWRITE_ATTENDANCE_COLLECTION_ID || '';
const ACADEMIES_COL =
  process.env.VITE_APPWRITE_ACADEMIES_COLLECTION_ID || process.env.APPWRITE_ACADEMIES_COLLECTION_ID || '';

const STUDENT_PAGE_SIZE = 200;
const ATTENDANCE_PAGE_SIZE = 500;
const MAX_ATTENDANCE_DOCS = 12_000;

/** Campos existentes em STUDENTS_ATTRS (verify-and-fix-schema-crm.mjs). */
const RETENTION_STUDENT_SELECT = [
  '$id',
  'name',
  'phone',
  'turma',
  'belt',
  'enrollmentDate',
  'converted_at',
  'student_status',
  'freeze_status',
  'retention_snoozed_until',
  'retention_in_contact',
  'plan',
  'academyId',
];

const RETENTION_STUDENT_SELECT_LEGACY = RETENTION_STUDENT_SELECT.filter(
  (key) => key !== 'retention_snoozed_until' && key !== 'retention_in_contact'
);

const STUDENT_QUERY_SELECT_ATTEMPTS = [RETENTION_STUDENT_SELECT, RETENTION_STUDENT_SELECT_LEGACY, null];

function json(res, status, body) {
  res.status(status).json(body);
}

function sinceIsoFromLookback(days, today = new Date()) {
  const d = addDays(today, -Math.max(1, Number(days) || ATTENDANCE_RETENTION_LOOKBACK_DAYS));
  return `${toYmd(d)}T00:00:00.000Z`;
}

function buildActiveStudentQueries(academyId, cursor, selectAttrs) {
  const queries = [
    Query.equal('academyId', academyId),
    Query.notEqual('student_status', STUDENT_STATUS.INACTIVE),
    Query.orderAsc('$id'),
    Query.limit(STUDENT_PAGE_SIZE),
  ];
  if (selectAttrs?.length) queries.splice(2, 0, Query.select(selectAttrs));
  if (cursor) queries.push(Query.cursorAfter(cursor));
  return queries;
}

/**
 * @param {import('node-appwrite').Databases} db
 * @param {string} academyId
 * @param {string[]|null} selectAttrs
 */
async function fetchAllActiveStudentsWithSelect(db, academyId, selectAttrs) {
  const all = [];
  let cursor = null;

  for (;;) {
    const page = await db.listDocuments(
      DB_ID,
      STUDENTS_COL,
      buildActiveStudentQueries(academyId, cursor, selectAttrs)
    );
    const docs = page.documents || [];
    all.push(...docs.map((doc) => mapAppwriteDocToStudent(doc)));

    if (docs.length < STUDENT_PAGE_SIZE) break;
    cursor = docs[docs.length - 1].$id;
  }

  return all;
}

/**
 * @param {import('node-appwrite').Databases} db
 * @param {string} academyId
 */
async function fetchAllActiveStudents(db, academyId) {
  if (!STUDENTS_COL) return [];

  let lastErr;
  for (const selectAttrs of STUDENT_QUERY_SELECT_ATTEMPTS) {
    try {
      const students = await fetchAllActiveStudentsWithSelect(db, academyId, selectAttrs);
      const staffIds = await listStaffProfileIds(db, DB_ID, STUDENTS_COL, academyId);
      // Professores ficam fora do alerta de aluno sumido.
      return staffIds.size ? students.filter((s) => !staffIds.has(String(s.id))) : students;
    } catch (e) {
      lastErr = e;
      console.warn(
        '[attendance-retention] student query failed, retrying…',
        selectAttrs,
        e?.message || e
      );
    }
  }
  throw lastErr;
}

/**
 * @param {import('node-appwrite').Databases} db
 * @param {string} academyId
 * @param {string} sinceIso
 */
async function fetchAttendanceSince(db, academyId, sinceIso) {
  if (!ATTENDANCE_COL) return { docs: [], truncated: false };

  const runQuery = (withOrder) => {
    const docs = [];
    let cursor = null;
    let truncated = false;

    return (async () => {
      for (;;) {
        const queries = [
          Query.equal('academy_id', academyId),
          Query.greaterThanEqual('checked_in_at', sinceIso),
          Query.limit(ATTENDANCE_PAGE_SIZE),
        ];
        if (withOrder) queries.splice(2, 0, Query.orderDesc('checked_in_at'));
        if (cursor) queries.push(Query.cursorAfter(cursor));

        const page = await db.listDocuments(DB_ID, ATTENDANCE_COL, queries);
        const batch = page.documents || [];
        docs.push(...batch);

        if (docs.length >= MAX_ATTENDANCE_DOCS) {
          truncated = true;
          break;
        }
        if (batch.length < ATTENDANCE_PAGE_SIZE) break;
        cursor = batch[batch.length - 1].$id;
      }

      return { docs: docs.slice(0, MAX_ATTENDANCE_DOCS), truncated };
    })();
  };

  try {
    return await runQuery(true);
  } catch (e) {
    console.warn('[attendance-retention] ordered attendance query failed, retrying without sort', e?.message || e);
    return await runQuery(false);
  }
}

function parseFilters(query = {}) {
  const turma = String(query.turma || '').trim();
  const belt = String(query.belt || '').trim();
  const includeAtRisk = query.include_at_risk !== '0' && query.include_at_risk !== 'false';
  const lookbackDays = Math.min(
    365,
    Math.max(14, Number(query.lookback_days) || ATTENDANCE_RETENTION_LOOKBACK_DAYS)
  );
  return { turma, belt, includeAtRisk, lookbackDays };
}

function applyStudentFilters(students, { turma, belt }) {
  let list = students;
  if (turma) {
    const t = turma.toLowerCase();
    list = list.filter((s) => String(s.turma || s.className || '').toLowerCase() === t);
  }
  if (belt) {
    const b = belt.toLowerCase();
    list = list.filter((s) => String(s.belt || '').toLowerCase() === b);
  }
  return list;
}

/**
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 */
export default async function attendanceRetentionHandler(req, res) {
  if (req.method !== 'GET') {
    return json(res, 405, { ok: false, erro: 'Method Not Allowed' });
  }

  const me = await ensureAuth(req, res);
  if (!me) return;
  const access = await ensureAcademyAccess(req, res, me);
  if (!access) return;

  const { academyId } = access;
  const filters = parseFilters(req.query || {});
  const today = new Date();
  const sinceIso = sinceIsoFromLookback(filters.lookbackDays, today);

  if (!STUDENTS_COL) {
    return json(res, 503, { ok: false, erro: 'Coleção de alunos não configurada' });
  }
  if (!ATTENDANCE_COL) {
    return json(res, 503, { ok: false, erro: 'Coleção de presença não configurada' });
  }

  try {
    const allStudents = await fetchAllActiveStudents(databases, academyId);
    const todayYmd = toYmd(today);
    const excludedFrozen = allStudents.filter((s) => isFreezeActive(s)).length;
    const excludedSnoozed = allStudents.filter((s) => {
      if (isFreezeActive(s)) return false;
      const snooze = String(s.retention_snoozed_until ?? s.retentionSnoozedUntil ?? '')
        .trim()
        .slice(0, 10);
      return Boolean(snooze && todayYmd <= snooze);
    }).length;
    const excludedInContact = allStudents.filter(
      (s) => s.retention_in_contact === true || s.retentionInContact === true
    ).length;
    const eligible = allStudents.filter((s) => isRetentionEligibleStudent(s, today));

    const filtered = applyStudentFilters(eligible, filters);

    let goalsContext = null;
    if (ACADEMIES_COL) {
      try {
        const academyDoc = await databases.getDocument(DB_ID, ACADEMIES_COL, academyId);
        const financeConfig = mergeFinanceConfigFromAcademyDoc(academyDoc || {});
        const classes = await listAcademyClassDocs(databases, academyId);
        goalsContext = buildWeeklyGoalsContext(financeConfig, classes);
      } catch (e) {
        console.warn('[attendance-retention] goals context unavailable', e?.message || e);
      }
    }

    const { docs: attendanceDocs, truncated } = await fetchAttendanceSince(
      databases,
      academyId,
      sinceIso
    );
    const lastCheckinByStudent = aggregateLastCheckinByStudent(attendanceDocs);
    const checkinsLast7DaysByStudent = aggregateCheckinsInWindowByStudent(attendanceDocs, undefined, today);
    const { summary, atRisk } = summarizeAttendanceRetention(filtered, lastCheckinByStudent, today, {
      checkinsLast7DaysByStudent,
      goalsContext,
    });
    const filterOptions = collectStudentFilterOptions(eligible);

    return json(res, 200, {
      ok: true,
      academyId,
      computedAt: new Date().toISOString(),
      lookbackDays: filters.lookbackDays,
      attendanceTruncated: truncated,
      excluded: {
        frozen: excludedFrozen,
        snoozed: excludedSnoozed,
        in_contact: excludedInContact,
      },
      filters: {
        turma: filters.turma || null,
        belt: filters.belt || null,
        turmas: filterOptions.turmas,
        belts: filterOptions.belts,
      },
      summary,
      at_risk: filters.includeAtRisk ? atRisk : [],
    });
  } catch (e) {
    console.error('[attendance-retention]', e);
    return json(res, 500, { ok: false, erro: e?.message || 'Falha ao calcular retenção por frequência' });
  }
}
