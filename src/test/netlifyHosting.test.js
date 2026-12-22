// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { buildRewriteRules, mergeQuery, resolveApiRoute } from '../../lib/hosting/vercelRewrites.js';
import { createNodeResponse, toNodeRequest } from '../../lib/hosting/nodeReqRes.js';
import { cronMatches, dueCrons } from '../../lib/hosting/cronSchedule.js';

const vercelConfig = JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
const RULES = buildRewriteRules(vercelConfig);
const route = (p) => {
  const r = resolveApiRoute(p, RULES);
  return r && { handler: r.handlerPath, query: Object.fromEntries(r.query) };
};

describe('resolveApiRoute (rewrites do vercel.json)', () => {
  it('mapeia rota com parâmetro regex', () => {
    expect(route('/api/billing/checkout')).toEqual({ handler: 'api/billing.js', query: { action: 'checkout' } });
    expect(route('/api/conversations/5537999990000')).toEqual({
      handler: 'api/conversations.js',
      query: { phone: '5537999990000' },
    });
  });

  it('mapeia rota com parâmetros nomeados no destino', () => {
    expect(route('/api/catraca/notif/tok123/porta')).toEqual({
      handler: 'api/agent.js',
      query: { route: 'catraca_monitor', token: 'tok123', evento: 'porta' },
    });
  });

  it('mapeia rotas fixas e fora de /api', () => {
    expect(route('/api/mcp')).toEqual({ handler: 'api/agent.js', query: { route: 'mcp' } });
    expect(route('/push')).toEqual({ handler: 'api/agent.js', query: { route: 'catraca_push' } });
    expect(route('/v1/webhooks/asaas')).toEqual({ handler: 'api/webhooks.js', query: { provider: 'asaas' } });
    expect(route('/api/inventory/movements')).toEqual({
      handler: 'api/leads.js',
      query: { route: 'inventory', movements: '1' },
    });
  });

  it('respeita a ordem das regras (mais específica primeiro)', () => {
    expect(route('/api/students/list')).toEqual({
      handler: 'api/leads.js',
      query: { route: 'students', action: 'list' },
    });
    expect(route('/api/leads/cron-aniversario')).toEqual({ handler: 'api/leads.js', query: { id: 'cron-aniversario' } });
  });

  it('cai no arquivo direto quando não há rewrite', () => {
    expect(route('/api/finance')).toEqual({ handler: 'api/finance.js', query: {} });
    expect(route('/api/cron/reset-usage')).toEqual({ handler: 'api/cron/reset-usage.js', query: {} });
    expect(route('/api/cron/automations-frequent')).toEqual({ handler: 'api/cron/automations-frequent.js', query: {} });
  });

  it('todo destino de rewrite aponta para um handler existente', () => {
    for (const r of RULES) {
      const file = r.destination.split('?')[0].replace(/^\//, '');
      expect(fs.existsSync(new URL(`../../${file}`, import.meta.url)), file).toBe(true);
    }
  });
});

describe('mergeQuery', () => {
  it('destino tem precedência e chaves repetidas viram array', () => {
    const q = mergeQuery(new URLSearchParams('route=x&a=1&a=2'), new URLSearchParams('route=mcp'));
    expect(q).toEqual({ a: ['1', '2'], route: 'mcp' });
  });
});

describe('nodeReqRes', () => {
  it('converte JSON, query e headers e devolve Response', async () => {
    const request = new Request('https://x.test/api/tasks?id=1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer t' },
      body: JSON.stringify({ a: 1 }),
    });
    const req = await toNodeRequest(request, { query: { id: '1' }, url: '/api/tasks?id=1' });
    expect(req.method).toBe('POST');
    expect(req.body).toEqual({ a: 1 });
    expect(req.headers.authorization).toBe('Bearer t');
    expect(req.query.id).toBe('1');

    const { res, done } = createNodeResponse();
    res.setHeader('X-Test', 'ok');
    res.status(201).json({ ok: true });
    const response = await done;
    expect(response.status).toBe(201);
    expect(response.headers.get('x-test')).toBe('ok');
    expect(await response.json()).toEqual({ ok: true });
  });

  it('mantém o corpo bruto legível quando bodyParser é false', async () => {
    const request = new Request('https://x.test/api/webhooks', { method: 'POST', body: '{"raw":true}' });
    const req = await toNodeRequest(request, { query: {}, url: '/api/webhooks', parseBody: false });
    expect(req.body).toBeUndefined();
    const chunks = [];
    for await (const c of req) chunks.push(c);
    expect(Buffer.concat(chunks).toString()).toBe('{"raw":true}');
  });

  it('suporta status(204).end() e redirect', async () => {
    const a = createNodeResponse();
    a.res.status(204).end();
    expect((await a.done).status).toBe(204);
    const b = createNodeResponse();
    b.res.redirect(302, '/login');
    const r = await b.done;
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe('/login');
  });
});

describe('cron', () => {
  it('casa expressões simples em UTC', () => {
    expect(cronMatches('30 11 * * *', new Date('2026-12-22T11:30:00Z'))).toBe(true);
    expect(cronMatches('30 11 * * *', new Date('2026-12-22T11:31:00Z'))).toBe(false);
    expect(cronMatches('0 0 1 * *', new Date('2026-12-01T00:00:00Z'))).toBe(true);
    expect(cronMatches('0 0 1 * *', new Date('2026-12-02T00:00:00Z'))).toBe(false);
    expect(cronMatches('*/15 * * * *', new Date('2026-12-22T10:45:00Z'))).toBe(true);
  });

  it('lista os crons do vercel.json que caem na janela de 15 min', () => {
    const paths = dueCrons(vercelConfig, new Date('2026-12-22T06:03:00Z')).map((c) => c.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/api/cron/reset-usage?action=finance-recurrence',
        '/api/cron/reset-usage?action=finance-settle-scheduled',
        '/api/cron/pagbank-reconcile',
      ])
    );
    expect(paths).not.toContain('/api/cron/plan-freeze'); // 06:15
    expect(dueCrons(vercelConfig, new Date('2026-12-22T06:15:00Z')).map((c) => c.path)).toContain('/api/cron/plan-freeze');
  });

  it('todo cron do vercel.json roda em algum momento do dia 1', () => {
    const hit = new Set();
    for (let m = 0; m < 24 * 60; m += 15) {
      dueCrons(vercelConfig, new Date(Date.UTC(2026, 11, 1, 0, m))).forEach((c) => hit.add(`${c.path}|${c.schedule}`));
    }
    expect(hit.size).toBe(vercelConfig.crons.length);
  });
});
