import { beforeEach, describe, expect, it, vi } from 'vitest';

const listDocuments = vi.fn();

vi.mock('node-appwrite', () => ({
  Permission: { read: (r) => r, update: (r) => r, delete: (r) => r },
  Role: { users: () => 'users' },
  Client: class {
    setEndpoint() { return this; }
    setProject() { return this; }
    setKey() { return this; }
  },
  Databases: class {},
  Query: {
    equal: (f, v) => ({ op: 'equal', f, v }),
    limit: (n) => ({ op: 'limit', n }),
    orderDesc: (f) => ({ op: 'orderDesc', f }),
    cursorAfter: (id) => ({ op: 'cursorAfter', id }),
    greaterThanEqual: (f, v) => ({ op: 'gte', f, v }),
    lessThan: (f, v) => ({ op: 'lt', f, v }),
  },
}));

vi.mock('../../lib/server/academyAccess.js', () => ({
  DB_ID: 'db',
  databases: { listDocuments },
  ensureAuth: vi.fn(),
  ensureAcademyAccess: vi.fn(),
}));

/** Simula o Appwrite: aplica limit e cursorAfter sobre uma lista ordenada. */
function fakeAppwrite(allDocs) {
  return async (_db, _col, queries) => {
    const limit = queries.find((q) => q.op === 'limit')?.n ?? 25;
    const cursor = queries.find((q) => q.op === 'cursorAfter')?.id;
    const start = cursor ? allDocs.findIndex((d) => d.$id === cursor) + 1 : 0;
    return { documents: allDocs.slice(start, start + limit) };
  };
}

describe('listAllMovesForSummary', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.VITE_APPWRITE_STOCK_MOVES_COLLECTION_ID = 'stock_moves';
    listDocuments.mockReset();
  });

  it('pagina com cursor sem repetir a primeira página (>100 movimentações)', async () => {
    const docs = Array.from({ length: 250 }, (_, i) => ({ $id: `m${i}`, tipo: 'saida', quantidade: 1 }));
    listDocuments.mockImplementation(fakeAppwrite(docs));
    const { listAllMovesForSummary } = await import('../../lib/server/inventoryMovementsReportHandler.js');

    const out = await listAllMovesForSummary('ac1', { query: { from: '2026-12-01', to: '2026-12-31' } });

    expect(out).toHaveLength(250);
    expect(new Set(out.map((d) => d.$id)).size).toBe(250);
    expect(listDocuments).toHaveBeenCalledTimes(3);
  });

  it('mantém os filtros de data e o cursor em todas as páginas', async () => {
    const docs = Array.from({ length: 150 }, (_, i) => ({ $id: `m${i}` }));
    listDocuments.mockImplementation(fakeAppwrite(docs));
    const { listAllMovesForSummary } = await import('../../lib/server/inventoryMovementsReportHandler.js');

    await listAllMovesForSummary('ac1', { query: { from: '2026-12-01', to: '2026-12-31' } });

    for (const [, , queries] of listDocuments.mock.calls) {
      expect(queries.some((q) => q.op === 'gte' && q.f === '$createdAt')).toBe(true);
      expect(queries.some((q) => q.op === 'lt' && q.f === '$createdAt')).toBe(true);
      expect(queries.find((q) => q.op === 'limit')?.n).toBe(100);
    }
    expect(listDocuments.mock.calls[1][2].find((q) => q.op === 'cursorAfter')?.id).toBe('m99');
  });

  it('para quando a página não traz documentos novos', async () => {
    const page = Array.from({ length: 100 }, (_, i) => ({ $id: `m${i}` }));
    listDocuments.mockResolvedValue({ documents: page });
    const { listAllMovesForSummary } = await import('../../lib/server/inventoryMovementsReportHandler.js');

    const out = await listAllMovesForSummary('ac1', { query: {} });

    expect(out).toHaveLength(100);
    expect(listDocuments).toHaveBeenCalledTimes(2);
  });
});
