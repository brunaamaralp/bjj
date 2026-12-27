/**
 * Ids dos perfis de professor (`students.profile_kind = professor`) de uma academia.
 *
 * Usado onde a consulta de alunos usa `Query.select` sem `profile_kind` (ex.: lista paginada),
 * para tirar professores da lista sem depender do atributo no select.
 * Se o atributo ainda não foi provisionado, a consulta falha e devolve conjunto vazio
 * (nenhum professor cadastrado = nada a filtrar).
 */
import { Query } from 'node-appwrite';
import { PROFILE_KIND_STAFF } from '../staffProfile.js';

const MAX_PAGES = 10;
const PAGE = 100;

/**
 * @param {import('node-appwrite').Databases} databases
 * @param {string} dbId
 * @param {string} studentsCol
 * @param {string} academyId
 * @returns {Promise<Set<string>>}
 */
export async function listStaffProfileIds(databases, dbId, studentsCol, academyId) {
  const ids = new Set();
  const aid = String(academyId || '').trim();
  if (!databases || !dbId || !studentsCol || !aid) return ids;
  let cursor = null;
  try {
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const q = [
        Query.equal('academyId', aid),
        Query.equal('profile_kind', PROFILE_KIND_STAFF),
        Query.select(['$id']),
        Query.limit(PAGE),
      ];
      if (cursor) q.push(Query.cursorAfter(cursor));
      const res = await databases.listDocuments(dbId, studentsCol, q);
      const docs = res.documents || [];
      for (const d of docs) if (d?.$id) ids.add(String(d.$id));
      if (docs.length < PAGE) break;
      cursor = docs[docs.length - 1].$id;
    }
  } catch (e) {
    const msg = String(e?.message || e);
    if (!/attribute not found|unknown attribute|profile_kind/i.test(msg)) {
      console.warn('[staffProfileIds] falha ao listar professores', msg);
    }
  }
  return ids;
}
