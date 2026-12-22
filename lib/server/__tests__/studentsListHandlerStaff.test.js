import { describe, expect, it, vi } from 'vitest';
import { handleStudentsList } from '../studentsListHandler.js';

function makeRes() {
  const res = { statusCode: 0, body: null };
  res.status = (c) => {
    res.statusCode = c;
    return res;
  };
  res.json = (b) => {
    res.body = b;
    return res;
  };
  return res;
}

const isStaffQuery = (queries) => queries.map(String).some((q) => q.includes('profile_kind'));
const isIdsOnly = (queries) => queries.map(String).some((q) => q.includes('select') && q.includes('"$id"]'));

describe('handleStudentsList — professores', () => {
  it('lista de alunos tira professores e desconta do total', async () => {
    const listDocuments = vi.fn(async (_db, _col, queries) => {
      if (isStaffQuery(queries)) {
        if (isIdsOnly(queries)) return { documents: [{ $id: 'p1' }], total: 1 };
        return { documents: [{ $id: 'p1' }], total: 1 };
      }
      return {
        documents: [
          { $id: 's1', name: 'Ana' },
          { $id: 'p1', name: 'Prof' },
        ],
        total: 2,
      };
    });
    const res = makeRes();
    await handleStudentsList({ method: 'GET', query: {} }, res, {
      databases: { listDocuments },
      dbId: 'db',
      studentsCol: 'students',
      academyId: 'ac1',
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.items.map((s) => s.id)).toEqual(['s1']);
    expect(res.body.total).toBe(1);
  });

  it('sem atributo provisionado, lista de alunos segue igual', async () => {
    const listDocuments = vi.fn(async (_db, _col, queries) => {
      if (isStaffQuery(queries)) throw new Error('Attribute not found in schema: profile_kind');
      return { documents: [{ $id: 's1', name: 'Ana' }], total: 1 };
    });
    const res = makeRes();
    await handleStudentsList({ method: 'GET', query: {} }, res, {
      databases: { listDocuments },
      dbId: 'db',
      studentsCol: 'students',
      academyId: 'ac1',
    });
    expect(res.body.items.map((s) => s.id)).toEqual(['s1']);
    expect(res.body.total).toBe(1);
  });

  it('profile_kind=professor devolve lista vazia se o atributo ainda não existe', async () => {
    const listDocuments = vi.fn(async () => {
      throw new Error('Attribute not found in schema: profile_kind');
    });
    const res = makeRes();
    await handleStudentsList({ method: 'GET', query: { profile_kind: 'professor' } }, res, {
      databases: { listDocuments },
      dbId: 'db',
      studentsCol: 'students',
      academyId: 'ac1',
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ items: [], total: 0 });
  });
});
