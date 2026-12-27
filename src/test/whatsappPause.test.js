import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  isWhatsappPaused,
  mergeWhatsappPauseIntoModules,
  shouldDiscardForWhatsappPause,
} from '../../lib/whatsappPause.js';
import { createMockReq, createMockRes } from './helpers/httpMock.js';

const m = vi.hoisted(() => ({
  academy: {},
  send: vi.fn(),
  updateDocument: vi.fn(),
}));
const AT = '2026-06-15T12:00:00.000Z';
const paused = { modules: JSON.stringify({ whatsappPaused: true }) };

vi.mock('../../lib/server/academyAccess.js', () => ({
  ensureAuth: vi.fn(async () => ({ $id: 'u1' })),
  ensureAcademyOwnerOrAdmin: vi.fn(async () => ({ academyId: 'a1', doc: m.academy })),
  ensureAcademyAccess: vi.fn(async () => ({ academyId: 'a1', doc: m.academy })),
  invalidateAcademyAccessCache: vi.fn(),
  databases: {
    getDocument: vi.fn(async () => m.academy),
    updateDocument: (...a) => m.updateDocument(...a),
  },
  DB_ID: 'db',
}));
vi.mock('../../lib/server/sendAutomationCron.js', () => ({ sendAutomationTemplateCron: (...a) => m.send(...a) }));
vi.mock('../../lib/server/zapsterSend.js', () => ({ sendZapsterText: (...a) => m.send(...a), sendZapsterMedia: vi.fn() }));

beforeEach(() => {
  m.academy = {};
  m.send.mockReset().mockResolvedValue({ ok: true });
  m.updateDocument.mockReset().mockResolvedValue({});
});

describe('whatsappPause — regras', () => {
  it('preserva as outras chaves de modules e registra a reativação', () => {
    const on = mergeWhatsappPauseIntoModules('{"finance":true,"ai":{"enabled":true}}', undefined, true);
    expect(on).toEqual({ finance: true, ai: { enabled: true }, whatsappPaused: true });
    const off = mergeWhatsappPauseIntoModules(on, undefined, false, AT);
    expect(off).toEqual({ finance: true, ai: { enabled: true }, whatsappResumedAt: AT });
    expect(isWhatsappPaused({ modules: off })).toBe(false);
  });

  it('salvar módulos em outra tela não mexe na pausa', () => {
    expect(mergeWhatsappPauseIntoModules(paused.modules, { finance: true, whatsappPaused: false }).whatsappPaused).toBe(true);
    expect(mergeWhatsappPauseIntoModules('{}', { whatsappPaused: true }).whatsappPaused).toBeUndefined();
  });

  it('descarta o que venceu antes da reativação, não o que vence depois', () => {
    const doc = { modules: { whatsappResumedAt: AT } };
    expect(shouldDiscardForWhatsappPause(doc, Date.parse(AT) - 1)).toBe(true);
    expect(shouldDiscardForWhatsappPause(doc, Date.parse(AT) + 1)).toBe(false);
    expect(shouldDiscardForWhatsappPause({}, 1)).toBe(false);
  });
});

describe('whatsappPause — servidor', () => {
  async function runCron(modules, sendAt) {
    vi.stubEnv('VITE_APPWRITE_LEADS_COLLECTION_ID', 'leads');
    vi.resetModules();
    const { runAutomations } = await import('../../lib/server/runAutomationsCron.js');
    const updateDocument = vi.fn().mockResolvedValue({});
    await runAutomations({
      listDocuments: vi.fn().mockResolvedValue({
        documents: [
          { $id: 'l1', academyId: 'a1', pending_automations: JSON.stringify([{ key: 'schedule_reminder', sendAt, sent: false }]) },
        ],
      }),
      getDocument: vi.fn().mockResolvedValue({
        $id: 'a1',
        modules: JSON.stringify(modules),
        automations_config: JSON.stringify({ schedule_reminder: { active: true, templateKey: 'reminder' } }),
      }),
      updateDocument,
    });
    return updateDocument;
  }

  it.each([[{ whatsappPaused: true }], [{ whatsappResumedAt: new Date().toISOString() }]])(
    'cron descarta item vencido sem enviar (%j)',
    async (modules) => {
      const upd = await runCron(modules, new Date(Date.now() - 60_000).toISOString());
      expect(m.send).not.toHaveBeenCalled();
      expect(upd.mock.calls[0][3].has_pending_automations).toBe(false);
    }
  );

  it('cron mantém na fila o que ainda não venceu', async () => {
    const upd = await runCron({ whatsappPaused: true }, new Date(Date.now() + 3_600_000).toISOString());
    expect(upd).not.toHaveBeenCalled();
  });

  it('cron envia normalmente sem pausa', async () => {
    await runCron({}, new Date(Date.now() - 60_000).toISOString());
    expect(m.send).toHaveBeenCalledTimes(1);
  });

  it('aviso ao dono não sai pausado', async () => {
    const { notifyAcademyOwner } = await import('../../lib/server/notifyAcademy.js');
    const doc = { phone: '11999999999', zapster_instance_id: 'i1' };
    await notifyAcademyOwner({ ...doc, ...paused }, 'trial_expired');
    expect(m.send).not.toHaveBeenCalled();
    await notifyAcademyOwner(doc, 'trial_expired');
    expect(m.send).toHaveBeenCalledTimes(1);
  });

  it('configuração grava a pausa sem apagar os módulos', async () => {
    m.academy = { modules: '{"finance":true}' };
    const { default: handler } = await import('../../lib/server/academySettingsHandler.js');
    const { res, state } = createMockRes();
    await handler(createMockReq({ method: 'POST', body: { whatsapp_paused: true } }), res);
    expect(state.statusCode).toBe(200);
    expect(JSON.parse(m.updateDocument.mock.calls[0][3].modules)).toEqual({ finance: true, whatsappPaused: true });
  });

  describe('api/whatsapp pausado e sem token', () => {
    async function call(action, body) {
      vi.stubEnv('ZAPSTER_TOKEN', '');
      vi.stubEnv('ZAPSTER_API_TOKEN', '');
      vi.stubEnv('VITE_APPWRITE_PROJECT', 'p');
      vi.stubEnv('APPWRITE_API_KEY', 'k');
      vi.stubEnv('VITE_APPWRITE_DATABASE_ID', 'db');
      vi.stubEnv('VITE_APPWRITE_CONVERSATIONS_COLLECTION_ID', 'conv');
      vi.stubEnv('VITE_APPWRITE_ACADEMIES_COLLECTION_ID', 'acad');
      vi.resetModules();
      const { Databases } = await import('node-appwrite');
      vi.spyOn(Databases.prototype, 'listDocuments').mockResolvedValue({ documents: [{ $id: 'c1', messages: '[]' }] });
      vi.spyOn(Databases.prototype, 'getDocument').mockResolvedValue({ $id: 'c1', messages: '[]' });
      const upd = vi.spyOn(Databases.prototype, 'updateDocument').mockResolvedValue({});
      const net = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('sem rede'));
      m.academy = { $id: 'a1', zapster_instance_id: 'i1', ...paused };
      const { default: handler } = await import('../../api/whatsapp.js');
      const { res, state } = createMockRes();
      await handler(
        createMockReq({ method: 'POST', url: '/api/whatsapp', query: { action }, headers: { 'content-type': 'application/json' }, body }),
        res
      );
      expect(net).not.toHaveBeenCalled();
      return { res: state, upd };
    }

    it('texto abre no WhatsApp da pessoa', async () => {
      const { res, upd } = await call('send', { phone: '11999999999', text: 'Oi', proactive: true });
      expect(res.statusCode).toBe(200);
      expect(res.body).toMatchObject({ channel: 'wa_me', enviado: false, wa_me_url: 'https://wa.me/5511999999999?text=Oi' });
      expect(upd).toHaveBeenCalled();
    });

    it.each([
      ['send', { phone: '11999999999', mediaUrl: 'https://x.test/a.png' }],
      ['reconcile', {}],
    ])('%s que depende da Zapster responde 409', async (action, body) => {
      const { res } = await call(action, body);
      expect(res.statusCode).toBe(409);
      expect(res.body.code).toBe('whatsapp_paused');
    });
  });
});
