import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  buildVariantsSavePayload,
  emptyEditVariantRow,
  variantRowsFromProduct,
} from '../lib/productCatalog.js';

let db;
beforeAll(async () => {
  vi.stubEnv('VITE_APPWRITE_PRODUCTS_COLLECTION_ID', 'products');
  vi.stubEnv('VITE_APPWRITE_PRODUCT_VARIANTS_COLLECTION_ID', 'variants');
  vi.resetModules();
  db = await import('../../lib/server/productCatalogDb.js');
});

function fakeDatabases({ parent, variants = [], missing = [] }) {
  const updates = [];
  return {
    updates,
    getDocument: async () => parent,
    listDocuments: async () => ({ documents: variants }),
    updateDocument: async (_db, col, id, data) => {
      const bad = missing.find((k) => k in data);
      if (bad) throw new Error(`Invalid document structure: Unknown attribute: "${bad}"`);
      updates.push({ col, id, data });
      return { ...parent, ...data, $id: id };
    },
  };
}

const parent = { $id: 'p1', academy_id: 'a1', name: 'Kimono', type: 'sale' };
const saveArgs = { dbId: 'd', academyId: 'a1', me: { $id: 'u' }, productId: 'p1' };

describe('salvar produto', () => {
  it('atributo ausente no schema não descarta preço nem descrição', async () => {
    const databases = fakeDatabases({ parent, missing: ['supplier', 'rental_price'] });
    await db.updateParentProduct(databases, 'd', 'a1', {
      product_id: 'p1',
      name: 'Kimono',
      description: 'Trançado',
      sale_price: 250,
      rental_price: 30,
      supplier: 'Atama',
    });
    expect(databases.updates).toHaveLength(1);
    expect(databases.updates[0].data).toMatchObject({ sale_price: 250, description: 'Trançado' });
    expect(databases.updates[0].data).not.toHaveProperty('supplier');
  });

  it('limpar preço específico e fornecedor grava a limpeza', async () => {
    const v = { $id: 'v1', product_id: 'p1', size: 'M', color: '', price_override: 90, supplier: 'X' };
    const databases = fakeDatabases({ parent, variants: [v] });
    const [row] = variantRowsFromProduct({
      variants: [{ id: 'v1', size: 'M', price_override: 90, supplier: 'X' }],
    });
    const rows = buildVariantsSavePayload([{ ...row, priceOverrideMask: '', supplier: '' }]);
    const out = await db.saveProductVariantsBatch(databases, { ...saveArgs, rows });
    expect(out.errors).toEqual([]);
    expect(databases.updates[0].data).toMatchObject({ price_override: null, supplier: '' });
    expect(databases.updates[0].data).not.toHaveProperty('cost_override');
  });

  it('novo tamanho leva o saldo inicial de venda e aluguel', () => {
    const base = { ...emptyEditVariantRow(), size: 'G' };
    expect(
      buildVariantsSavePayload([{ ...base, initial_sale_quantity: '3', initial_rental_quantity: '2' }])[0]
    ).toMatchObject({ initial_sale_quantity: 3, initial_rental_quantity: 2 });
    expect(buildVariantsSavePayload([{ ...base, initial_quantity: '4' }])[0]).toMatchObject({
      initial_sale_quantity: 4,
    });
  });

  it('linha marcada para exclusão não é enviada como alteração', () => {
    const [row] = variantRowsFromProduct({ variants: [{ id: 'v1', size: 'M' }] });
    expect(buildVariantsSavePayload([{ ...row, minimum_level: '9', _pendingDelete: true }])).toEqual([]);
  });
});
