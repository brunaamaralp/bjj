import { beforeEach, describe, expect, it, vi } from 'vitest';

// O módulo lê o ID da coleção quando é carregado: definir antes dos imports
// para o teste não depender do .env local.
vi.hoisted(() => {
  process.env.VITE_APPWRITE_STUDENT_PAYMENTS_COL_ID = 'payments-col';
});

const handlerMocks = vi.hoisted(() => ({
  listDocuments: vi.fn(),
  updateDocument: vi.fn(),
  getDocument: vi.fn(),
  createDocument: vi.fn(),
  deleteDocument: vi.fn(),
  recordFinancialAudit: vi.fn(),
  mirrorStudentPaymentToFinancialTx: vi.fn(),
  assertOrRepairStudentInAcademy: vi.fn(),
  syncStudentOverdueAfterPayment: vi.fn(),
  scheduleControlIdOverdueReconcile: vi.fn(),
  isAcademyOwnerOrAdminUser: vi.fn(),
  cancelFinancialTxMirrorsForPayment: vi.fn(),
  reverseSettledFinanceTx: vi.fn(),
}));

vi.mock('node-appwrite', () => ({
  Query: {
    equal: (k, v) => ({ op: 'eq', k, v }),
    limit: (n) => ({ op: 'limit', n }),
    orderDesc: (k) => ({ op: 'orderDesc', k }),
    cursorAfter: (id) => ({ op: 'cursorAfter', id }),
    offset: (n) => ({ op: 'offset', n }),
  },
  ID: { unique: () => 'id-new' },
  Permission: {
    read: () => 'read',
    update: () => 'update',
  },
  Role: {
    users: () => 'users',
  },
}));

vi.mock('../../lib/server/academyAccess.js', () => ({
  apiErro: vi.fn(),
  logApiError: vi.fn(),
  ensureAuth: vi.fn(),
  ensureAcademyAccess: vi.fn(),
  ensureAcademyOwnerOrAdmin: vi.fn().mockResolvedValue(true),
  isAcademyOwnerOrAdminUser: handlerMocks.isAcademyOwnerOrAdminUser,
  DB_ID: 'db-test',
  databases: {
    listDocuments: handlerMocks.listDocuments,
    updateDocument: handlerMocks.updateDocument,
    getDocument: handlerMocks.getDocument,
    createDocument: handlerMocks.createDocument,
    deleteDocument: handlerMocks.deleteDocument,
  },
}));

vi.mock('../../lib/server/friendlyError.js', () => ({
  apiErro: (e) => e?.message || 'erro',
  logApiError: vi.fn(),
}));

vi.mock('../../lib/server/financialAuditLog.js', () => ({
  recordFinancialAudit: handlerMocks.recordFinancialAudit,
}));

vi.mock('../../lib/server/studentPaymentMirrorCancel.js', () => ({
  cancelFinancialTxMirrorsForPayment: handlerMocks.cancelFinancialTxMirrorsForPayment,
}));

vi.mock('../../lib/server/financeTxReverse.js', () => ({
  reverseSettledFinanceTx: handlerMocks.reverseSettledFinanceTx,
}));

vi.mock('../../lib/server/studentPaymentFinancialTxMirror.js', () => ({
  mirrorStudentPaymentToFinancialTx: handlerMocks.mirrorStudentPaymentToFinancialTx,
}));

vi.mock('../../lib/server/studentAcademyRepair.js', () => ({
  assertOrRepairStudentInAcademy: handlerMocks.assertOrRepairStudentInAcademy,
}));

vi.mock('../../lib/server/studentOverdueSync.js', () => ({
  syncStudentOverdueAfterPayment: handlerMocks.syncStudentOverdueAfterPayment,
}));

vi.mock('../../lib/server/controlidOverdueAccess.js', () => ({
  scheduleControlIdOverdueReconcile: handlerMocks.scheduleControlIdOverdueReconcile,
}));

vi.mock('../../lib/server/studentPaymentBundleCreate.js', () => ({
  createBundlePaymentServer: vi.fn(),
  repairBundleCoverageForMonth: vi.fn().mockResolvedValue({ repaired: [] }),
}));

vi.mock('../../lib/server/financeReceivablesData.js', () => ({
  listBundleCoveragePaymentsForAcademy: vi.fn().mockResolvedValue({ rows: [] }),
}));

vi.mock('@vercel/functions', () => ({
  waitUntil: (task) => {
    // Em teste, executa imediatamente para assertir o agendamento do repair.
    void Promise.resolve(task);
  },
}));

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

describe('studentPaymentsHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.VITE_APPWRITE_FINANCIAL_TX_COLLECTION_ID = 'financial-tx-col';
    handlerMocks.listDocuments.mockReset();
    handlerMocks.updateDocument.mockReset();
    handlerMocks.getDocument.mockReset();
    handlerMocks.createDocument.mockReset();
    handlerMocks.assertOrRepairStudentInAcademy.mockResolvedValue({
      $id: 'lead-1',
      plan: 'Plano legado',
      due_day: 10,
    });
    handlerMocks.mirrorStudentPaymentToFinancialTx.mockResolvedValue({ mirrorId: null, warning: null });
    handlerMocks.cancelFinancialTxMirrorsForPayment.mockResolvedValue({ cancelledIds: [], errors: [] });
    handlerMocks.reverseSettledFinanceTx.mockResolvedValue({ original: {}, reversal: {} });
    handlerMocks.syncStudentOverdueAfterPayment.mockResolvedValue({ updated: false });
    handlerMocks.isAcademyOwnerOrAdminUser.mockResolvedValue(true);
  });

  it('preserva o amount explícito novo ao registrar pagamento sobre um lançamento existente do mês', async () => {
    const prev = {
      $id: 'pay-1',
      lead_id: 'lead-1',
      academy_id: 'acad-1',
      amount: 180,
      expected_amount: 180,
      paid_amount: null,
      status: 'pending',
      method: 'pix',
      account: '',
      plan_name: 'Plano legado',
      reference_month: '2026-06',
      payment_category: 'plan',
      financial_tx_id: '',
    };
    handlerMocks.listDocuments.mockResolvedValueOnce({ documents: [prev] });
    handlerMocks.updateDocument.mockImplementation(async (_db, _col, id, payload) => ({ ...prev, ...payload, $id: id }));
    handlerMocks.getDocument.mockResolvedValue({ ...prev, amount: 180, paid_amount: 220, status: 'paid' });

    const { handleCreateStudentPayment } = await import('../../lib/server/studentPaymentsHandler.js');
    const res = mockRes();

    await handleCreateStudentPayment(
      {
        body: {
          lead_id: 'lead-1',
          amount: 220,
          paid_amount: 220,
          expected_amount: 220,
          method: 'pix',
          status: 'paid',
          reference_month: '2026-06',
          payment_category: 'plan',
        },
      },
      res,
      'acad-1',
      { $id: 'user-1' },
      { financeConfig: '{}' }
    );

    expect(handlerMocks.updateDocument).toHaveBeenCalledWith(
      'db-test',
      expect.any(String),
      'pay-1',
      expect.objectContaining({
        amount: 220,
        expected_amount: 220,
        paid_amount: 220,
      })
    );
    expect(res.statusCode).toBe(200);
  });

  it('preserva o amount original no PATCH quando muda apenas o valor pago', async () => {
    const prev = {
      $id: 'pay-2',
      lead_id: 'lead-1',
      academy_id: 'acad-1',
      amount: 180,
      expected_amount: 180,
      paid_amount: null,
      status: 'pending',
      method: 'pix',
      account: '',
      plan_name: 'Plano legado',
      reference_month: '2026-06',
      payment_category: 'plan',
      financial_tx_id: '',
    };
    handlerMocks.getDocument
      .mockResolvedValueOnce(prev)
      .mockResolvedValueOnce({ ...prev, status: 'partial', paid_amount: 90, amount: 180 });
    handlerMocks.listDocuments.mockResolvedValueOnce({ documents: [] });
    handlerMocks.updateDocument.mockImplementation(async (_db, _col, id, payload) => ({ ...prev, ...payload, $id: id }));

    const { handlePatchStudentPayment } = await import('../../lib/server/studentPaymentsHandler.js');
    const res = mockRes();

    await handlePatchStudentPayment(
      {
        query: { id: 'pay-2' },
        body: {
          status: 'partial',
          paid_amount: 90,
        },
      },
      res,
      'acad-1',
      { $id: 'user-1' },
      { financeConfig: '{}' }
    );

    expect(handlerMocks.updateDocument).toHaveBeenCalledWith(
      'db-test',
      expect.any(String),
      'pay-2',
      expect.objectContaining({
        amount: 180,
        paid_amount: 90,
      })
    );
    expect(res.statusCode).toBe(200);
  });

  it('preserva amount e expected_amount explícitos iguais a zero no create', async () => {
    handlerMocks.listDocuments.mockResolvedValue({ documents: [] });
    handlerMocks.createDocument.mockImplementation(async (_db, _col, id, payload) => ({
      ...payload,
      $id: id,
    }));
    handlerMocks.getDocument.mockResolvedValue({
      $id: 'pay-3',
      lead_id: 'lead-1',
      academy_id: 'acad-1',
      amount: 0,
      expected_amount: 0,
      paid_amount: 0,
      status: 'paid',
      payment_category: 'plan',
      financial_tx_id: '',
    });

    const { handleCreateStudentPayment } = await import('../../lib/server/studentPaymentsHandler.js');
    const res = mockRes();

    await handleCreateStudentPayment(
      {
        body: {
          lead_id: 'lead-1',
          amount: 0,
          expected_amount: 0,
          paid_amount: 0,
          method: 'pix',
          status: 'paid',
          reference_month: '2026-07',
          payment_category: 'plan',
        },
      },
      res,
      'acad-1',
      { $id: 'user-1' },
      { financeConfig: '{}' }
    );

    expect(handlerMocks.createDocument).toHaveBeenCalledWith(
      'db-test',
      expect.any(String),
      'id-new',
      expect.objectContaining({
        amount: 0,
        expected_amount: 0,
        paid_amount: 0,
      }),
      ['read', 'update']
    );
    expect(res.statusCode).toBe(200);
  });

  it('permite dois meses de competência distintos com mesmo valor e paid_at', async () => {
    const existingMonth = {
      $id: 'pay-aug',
      lead_id: 'lead-1',
      academy_id: 'acad-1',
      amount: 200,
      paid_amount: 200,
      status: 'paid',
      method: 'pix',
      paid_at: '2026-07-08T15:00:00.000Z',
      reference_month: '2026-08',
      payment_category: 'plan',
    };
    handlerMocks.listDocuments
      .mockResolvedValueOnce({ documents: [] })
      .mockResolvedValueOnce({ documents: [existingMonth] });
    handlerMocks.createDocument.mockImplementation(async (_db, _col, id, payload) => ({
      ...payload,
      $id: id,
    }));
    handlerMocks.getDocument.mockResolvedValue({
      $id: 'pay-sep',
      lead_id: 'lead-1',
      academy_id: 'acad-1',
      amount: 200,
      paid_amount: 200,
      status: 'paid',
      reference_month: '2026-09',
      payment_category: 'plan',
      financial_tx_id: '',
    });

    const { handleCreateStudentPayment } = await import('../../lib/server/studentPaymentsHandler.js');
    const res = mockRes();

    await handleCreateStudentPayment(
      {
        body: {
          lead_id: 'lead-1',
          amount: 200,
          paid_amount: 200,
          method: 'pix',
          status: 'paid',
          paid_at: '2026-07-08T15:00:00.000Z',
          reference_month: '2026-09',
          payment_category: 'plan',
        },
      },
      res,
      'acad-1',
      { $id: 'user-1' },
      { financeConfig: '{}' }
    );

    expect(handlerMocks.createDocument).toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it('cria taxa avulsa sem upsert por reference_month', async () => {
    handlerMocks.listDocuments.mockResolvedValue({ documents: [] });
    handlerMocks.createDocument.mockImplementation(async (_db, _col, id, payload) => ({
      ...payload,
      $id: id,
    }));
    handlerMocks.getDocument.mockResolvedValue({
      $id: 'fee-1',
      lead_id: 'lead-1',
      academy_id: 'acad-1',
      amount: 50,
      status: 'paid',
      payment_category: 'fee',
      reference_month: null,
    });

    const { handleCreateStudentPayment } = await import('../../lib/server/studentPaymentsHandler.js');
    const res = mockRes();

    await handleCreateStudentPayment(
      {
        body: {
          lead_id: 'lead-1',
          amount: 50,
          paid_amount: 50,
          method: 'pix',
          status: 'paid',
          paid_at: '2026-06-15T12:00:00.000Z',
          payment_category: 'fee',
          note: 'Taxa competição',
        },
      },
      res,
      'acad-1',
      { $id: 'user-1' },
      { financeConfig: '{}' }
    );

    expect(handlerMocks.createDocument).toHaveBeenCalled();
    // Sem upsert por reference_month (taxa avulsa) — createDocument, não update do mês.
    const updateIds = handlerMocks.updateDocument.mock.calls.map((c) => c[2]);
    expect(updateIds.every((id) => id === 'id-new' || id === 'fee-1')).toBe(true);
    expect(res.statusCode).toBe(200);
  });

  it('desvincula mês covered de pacote ao registrar mensalidade avulsa', async () => {
    const prev = {
      $id: 'child-1',
      lead_id: 'lead-1',
      academy_id: 'acad-1',
      amount: 0,
      status: 'covered',
      method: 'pix',
      account: '',
      plan_name: 'Anual',
      reference_month: '2026-08',
      payment_category: 'bundle',
      bundle_origin_id: 'anchor-1',
    };
    handlerMocks.listDocuments.mockImplementation(async (_db, _col, queries) => {
      const q = JSON.stringify(queries || []);
      if (q.includes('2026-08')) return { documents: [prev] };
      return { documents: [] };
    });
    handlerMocks.updateDocument.mockImplementation(async (_db, _col, id, payload) => ({
      ...prev,
      ...payload,
      $id: id,
    }));
    handlerMocks.getDocument.mockResolvedValue({
      ...prev,
      payment_category: 'plan',
      status: 'paid',
      amount: 200,
      bundle_origin_id: null,
    });

    const { handleCreateStudentPayment } = await import('../../lib/server/studentPaymentsHandler.js');
    const res = mockRes();

    await handleCreateStudentPayment(
      {
        body: {
          lead_id: 'lead-1',
          amount: 200,
          paid_amount: 200,
          method: 'pix',
          status: 'paid',
          reference_month: '2026-08',
          payment_category: 'plan',
        },
      },
      res,
      'acad-1',
      { $id: 'user-1' },
      { financeConfig: '{}' }
    );

    expect(res.statusCode).toBe(200);
    expect(handlerMocks.updateDocument).toHaveBeenCalledWith(
      'db-test',
      expect.any(String),
      'child-1',
      expect.objectContaining({
        payment_category: 'plan',
        bundle_origin_id: null,
      })
    );
    expect(handlerMocks.createDocument).not.toHaveBeenCalled();
  });

  it('estorna via reverseSettledFinanceTx quando financial_tx liquidado', async () => {
    const prev = {
      $id: 'pay-reverse-settled',
      lead_id: 'lead-1',
      academy_id: 'acad-1',
      amount: 319,
      status: 'paid',
      payment_category: 'plan',
      financial_tx_id: 'tx-settled',
    };
    handlerMocks.getDocument
      .mockResolvedValueOnce(prev)
      .mockResolvedValueOnce({ $id: 'tx-settled', status: 'settled', gross: 319 })
      .mockResolvedValueOnce({ ...prev, status: 'cancelled', financial_tx_id: 'tx-settled' });
    handlerMocks.listDocuments.mockResolvedValueOnce({ documents: [] });
    handlerMocks.updateDocument.mockImplementation(async (_db, _col, id, payload) => ({
      ...prev,
      ...payload,
      $id: id,
    }));
    handlerMocks.reverseSettledFinanceTx.mockResolvedValue({
      original: { id: 'tx-settled' },
      reversal: { id: 'tx-rev' },
    });

    const { handlePatchStudentPayment } = await import('../../lib/server/studentPaymentsHandler.js');
    const res = mockRes();

    await handlePatchStudentPayment(
      { query: { id: 'pay-reverse-settled' }, body: { action: 'reverse' } },
      res,
      'acad-1',
      { $id: 'user-1' },
      { financeConfig: '{}' }
    );

    expect(handlerMocks.reverseSettledFinanceTx).toHaveBeenCalledWith(
      expect.objectContaining({
        academyId: 'acad-1',
        reason: 'Estorno mensalidade',
      })
    );
    expect(handlerMocks.cancelFinancialTxMirrorsForPayment).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
  });

  it('cancela espelhos (principal + troco) ao estornar sem financial_tx_id', async () => {
    const prev = {
      $id: 'pay-reverse',
      lead_id: 'lead-1',
      academy_id: 'acad-1',
      amount: 200,
      status: 'paid',
      payment_category: 'plan',
      financial_tx_id: '',
    };
    handlerMocks.getDocument
      .mockResolvedValueOnce(prev)
      .mockResolvedValueOnce({ ...prev, status: 'cancelled' });
    handlerMocks.listDocuments.mockResolvedValueOnce({ documents: [] });
    handlerMocks.updateDocument.mockImplementation(async (_db, _col, id, payload) => ({
      ...prev,
      ...payload,
      $id: id,
    }));
    handlerMocks.cancelFinancialTxMirrorsForPayment.mockResolvedValue({
      cancelledIds: ['tx-main', 'tx-troco'],
      errors: [],
    });

    const { handlePatchStudentPayment } = await import('../../lib/server/studentPaymentsHandler.js');
    const res = mockRes();

    await handlePatchStudentPayment(
      { query: { id: 'pay-reverse' }, body: { action: 'reverse' } },
      res,
      'acad-1',
      { $id: 'user-1' },
      { financeConfig: '{}' }
    );

    expect(handlerMocks.cancelFinancialTxMirrorsForPayment).toHaveBeenCalledWith('pay-reverse', {
      explicitTxId: '',
    });
    expect(handlerMocks.mirrorStudentPaymentToFinancialTx).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
  });

  it('cancela espelhos antes de excluir pagamento', async () => {
    const prev = {
      $id: 'pay-del',
      lead_id: 'lead-1',
      academy_id: 'acad-1',
      amount: 150,
      status: 'paid',
      payment_category: 'fee',
      financial_tx_id: 'tx-fee',
    };
    handlerMocks.getDocument.mockResolvedValueOnce(prev);
    handlerMocks.deleteDocument.mockResolvedValueOnce({});
    handlerMocks.cancelFinancialTxMirrorsForPayment.mockResolvedValue({
      cancelledIds: ['tx-fee', 'tx-troco'],
      errors: [],
    });

    const { handleDeleteStudentPayment } = await import('../../lib/server/studentPaymentsHandler.js');
    const res = mockRes();

    await handleDeleteStudentPayment(
      { query: { id: 'pay-del' } },
      res,
      'acad-1',
      { $id: 'user-1' },
      {}
    );

    expect(handlerMocks.cancelFinancialTxMirrorsForPayment).toHaveBeenCalledWith('pay-del', {
      explicitTxId: 'tx-fee',
    });
    expect(handlerMocks.deleteDocument).toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
  });
});

describe('handleListStudentPayments — repair de pacote', () => {
  it('repara cobertura só na primeira página da listagem', async () => {
    process.env.VITE_APPWRITE_STUDENT_PAYMENTS_COL_ID = 'payments-col';
    handlerMocks.listDocuments.mockResolvedValue({
      documents: [{ $id: 'p1', payment_category: 'plan', status: 'paid', lead_id: 's1' }],
      total: 1,
    });

    const bundleCreate = await import('../../lib/server/studentPaymentBundleCreate.js');
    const { handleListStudentPayments } = await import('../../lib/server/studentPaymentsHandler.js');
    const res = mockRes();

    await handleListStudentPayments(
      { query: { reference_month: '2026-07', page: '1', limit: '100' } },
      res,
      'acad-1'
    );

    expect(bundleCreate.repairBundleCoverageForMonth).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(200);
    expect(res.body.payments).toHaveLength(1);
    expect(res.body.bundle_covered_lead_ids).toEqual([]);

    vi.mocked(bundleCreate.repairBundleCoverageForMonth).mockClear();
    handlerMocks.listDocuments.mockResolvedValue({
      documents: [{ $id: 'p2', payment_category: 'plan', status: 'paid', lead_id: 's2' }],
      total: 2,
    });

    await handleListStudentPayments(
      { query: { reference_month: '2026-07', page: '2', limit: '100' } },
      res,
      'acad-1'
    );

    expect(bundleCreate.repairBundleCoverageForMonth).not.toHaveBeenCalled();
  });

  it('não repara cobertura quando usa cursor de paginação', async () => {
    process.env.VITE_APPWRITE_STUDENT_PAYMENTS_COL_ID = 'payments-col';
    handlerMocks.listDocuments.mockResolvedValue({
      documents: [{ $id: 'p3', payment_category: 'plan', status: 'paid', lead_id: 's3' }],
      total: 3,
    });

    const bundleCreate = await import('../../lib/server/studentPaymentBundleCreate.js');
    const { handleListStudentPayments } = await import('../../lib/server/studentPaymentsHandler.js');
    const res = mockRes();

    vi.mocked(bundleCreate.repairBundleCoverageForMonth).mockClear();

    await handleListStudentPayments(
      { query: { reference_month: '2026-07', page: '1', limit: '100', cursor: 'p2' } },
      res,
      'acad-1'
    );

    expect(bundleCreate.repairBundleCoverageForMonth).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
  });

  it('gera PDF de mensalidade mesmo se a busca do aluno falhar', async () => {
    process.env.VITE_APPWRITE_STUDENT_PAYMENTS_COL_ID = 'payments-col';
    handlerMocks.assertOrRepairStudentInAcademy.mockRejectedValueOnce(Object.assign(new Error('forbidden'), { code: 'FORBIDDEN' }));
    handlerMocks.getDocument.mockResolvedValueOnce({
      $id: 'pay-pdf-1',
      academy_id: 'acad-1',
      lead_id: 'lead-missing',
      status: 'paid',
      amount: 180,
      paid_amount: 180,
      method: 'pix',
      plan_name: 'Mensal',
      reference_month: '2026-08',
      payment_category: 'plan',
      paid_at: '2026-08-10T12:00:00.000Z',
    });

    const { handlePaymentReceiptPdf } = await import('../../lib/server/studentPaymentsHandler.js');
    const res = {
      statusCode: 200,
      body: null,
      headers: {},
      setHeader(k, v) {
        this.headers[k] = v;
        return this;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      },
      send(payload) {
        this.body = payload;
        return this;
      },
    };

    await handlePaymentReceiptPdf(
      { query: { id: 'pay-pdf-1', format: 'pdf' } },
      res,
      'acad-1',
      { name: 'Academia Teste', settings: '{}' }
    );

    expect(res.statusCode).toBe(200);
    expect(String(res.headers['Content-Type'] || '')).toContain('application/pdf');
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect(res.body.slice(0, 5).toString()).toBe('%PDF-');
  });
});
