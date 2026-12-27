import { mapAppwriteDocToStudent } from '../../src/lib/mapAppwriteStudentDoc.js';
import {
  buildStudentsListDocumentQueries,
  filterStudentsListItems,
  listStudentsDocumentsWithFallback,
  parseStudentsListQueryParams,
  resolveStudentTurmaKey,
} from './studentsListQuery.js';
import { apiErro, logApiError } from './friendlyError.js';
import { listStaffProfileIds } from './staffProfileIds.js';
import { PROFILE_KIND_STAFF } from '../staffProfile.js';

/**
 * Quantos professores entram nos mesmos filtros da lista (para descontar do total de alunos).
 */
async function countStaffMatchingList(databases, dbId, studentsCol, academyId, opts, turmaKey) {
  try {
    const queries = buildStudentsListDocumentQueries(
      academyId,
      { ...opts, profileKind: PROFILE_KIND_STAFF, limit: 1, cursor: undefined, offset: undefined },
      turmaKey,
      { withSelect: false, withStatusFilter: true }
    );
    const res = await databases.listDocuments(dbId, studentsCol, queries);
    return typeof res.total === 'number' ? res.total : 0;
  } catch {
    return 0;
  }
}

/**
 * GET /api/students/list — listagem paginada com campos mínimos.
 */
export async function handleStudentsList(req, res, { databases, dbId, studentsCol, academyId }) {
  if (req.method !== 'GET') {
    return res.status(405).json({ sucesso: false, erro: 'Método não permitido' });
  }

  const opts = parseStudentsListQueryParams(req.query || {});
  const turmaKey = resolveStudentTurmaKey();

  const staffMode = opts.profileKind === PROFILE_KIND_STAFF;

  try {
    let listed;
    let staffIds = null;
    if (staffMode) {
      try {
        listed = await listStudentsDocumentsWithFallback(
          databases,
          dbId,
          studentsCol,
          academyId,
          opts,
          turmaKey
        );
      } catch (e) {
        // Atributo `profile_kind` ainda não provisionado: nenhum professor cadastrado.
        console.warn('[students/list] lista de professores indisponível', e?.message || e);
        return res.status(200).json({ sucesso: true, items: [], next_cursor: null, total: 0 });
      }
    } else {
      [listed, staffIds] = await Promise.all([
        listStudentsDocumentsWithFallback(databases, dbId, studentsCol, academyId, opts, turmaKey),
        listStaffProfileIds(databases, dbId, studentsCol, academyId),
      ]);
    }
    const { documents, postFilterStatus } = listed;
    let { total } = listed;
    let items = documents.map((doc) => mapAppwriteDocToStudent(doc));
    if (postFilterStatus) {
      items = filterStudentsListItems(items, opts.studentStatus);
    }
    if (staffIds && staffIds.size > 0) {
      items = items.filter((s) => !staffIds.has(String(s.id)));
      if (typeof total === 'number') {
        const staffTotal = await countStaffMatchingList(
          databases,
          dbId,
          studentsCol,
          academyId,
          opts,
          turmaKey
        );
        total = Math.max(0, total - staffTotal);
      }
    }
    const lastId = documents.length ? documents[documents.length - 1].$id : null;
    const pageFull = documents.length === opts.limit;

    return res.status(200).json({
      sucesso: true,
      items,
      next_cursor: pageFull && lastId ? String(lastId) : null,
      total,
    });
  } catch (e) {
    logApiError('students/list', e);
    return res.status(500).json({ sucesso: false, erro: apiErro(e, 'load') });
  }
}
