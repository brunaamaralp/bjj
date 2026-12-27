import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  process.env.VITE_APPWRITE_PRODUCTS_COLLECTION_ID = 'products';
  process.env.VITE_APPWRITE_PRODUCT_VARIANTS_COLLECTION_ID = 'variants';
  return { recordAcademyEvent: vi.fn() };
});
vi.mock('../../lib/server/academyEvents.js', async (orig) => ({
  ...(await orig()),
  recordAcademyEvent: h.recordAcademyEvent,
}));

import { executeStockItemCheck } from '../../lib/server/inventoryMoveHandler.js';
import { countCheckedToday, isCheckedToday } from '../lib/stockCheck.js';

function fakeDb({ missing = false } = {}) {
  const docs = {
    variants: { v1: { $id: 'v1', product_id: 'p1', academy_id: 'a1', size: 'M', current_quantity: 2 } },
    products: { p1: { $id: 'p1', academy_id: 'a1', name: 'Kimono' } },
  };
  return {
    getDocument: async (_d, col, id) => {
      const doc = docs[col]?.[id];
      if (!doc) throw new Error('Document with the requested ID could not be found.');
      return doc;
    },
    listDocuments: async () => ({ documents: [] }),
    updateDocument: vi.fn(async (_d, _c, id, data) => {
      if (missing) throw new Error('Invalid document structure: Unknown attribute: "last_checked"');
      return { $id: id, ...data };
    }),
  };
}
const args = { dbId: 'd', stockItemsCol: 'stock', itemEstoqueId: 'v1', academy_id: 'a1' };

describe('executeStockItemCheck', () => {
  beforeEach(() => h.recordAcademyEvent.mockReset());

  it('confere variante do catálogo novo na coleção certa e permite desfazer', async () => {
    const db = fakeDb();
    const out = await executeStockItemCheck(db, args);
    expect(out.ok).toBe(true);
    expect(db.updateDocument.mock.calls[0].slice(1, 3)).toEqual(['variants', 'v1']);
    expect(isCheckedToday(out.item.last_checked)).toBe(true);
    await executeStockItemCheck(db, { ...args, checked: false });
    expect(db.updateDocument.mock.calls[1][3]).toEqual({ last_checked: null });
  });

  it('sem last_checked no schema grava na auditoria', async () => {
    h.recordAcademyEvent.mockResolvedValue({ $id: 'e1' });
    const out = await executeStockItemCheck(fakeDb({ missing: true }), args);
    expect(out.ok).toBe(true);
    expect(h.recordAcademyEvent.mock.calls[0][0]).toMatchObject({
      event_type: 'inventory_checked',
      target_id: 'v1',
    });
  });

  it('não confirma quando não há onde gravar', async () => {
    h.recordAcademyEvent.mockResolvedValue(null);
    const out = await executeStockItemCheck(fakeDb({ missing: true }), args);
    expect(out).toMatchObject({ ok: false, error: 'stock_check_storage_missing' });
  });

  it('recusa item de outra academia', async () => {
    const out = await executeStockItemCheck(fakeDb(), { ...args, academy_id: 'a2' });
    expect(out).toMatchObject({ ok: false, status: 403 });
  });
});

it('countCheckedToday conta só conferências do dia', () => {
  const now = new Date('2026-12-27T15:00:00');
  expect(
    countCheckedToday(
      [
        { id: '1', last_checked: '2026-12-27' },
        { id: '2', last_checked: '2026-12-26' },
        { id: '3', last_checked: '' },
      ],
      now
    )
  ).toEqual({ checked: 1, total: 3 });
});
