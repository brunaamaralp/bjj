// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../../../cloudflare/catraca-worker.js';
import { configWithPlainPassword } from '../controlidService.js';

const env = { CATRACA_SECRET: 'segredo', ALLOWED_IPS: '' };

function req(path, { method = 'GET', ip = '200.1.2.3', body, headers = {} } = {}) {
  return new Request(`http://catraca.navefit.com${path}`, {
    method,
    body,
    headers: { 'CF-Connecting-IP': ip, ...headers },
  });
}

describe('cloudflare/catraca-worker', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('repassa /push para https://www.navefit.com com caminho, query e X-Catraca-Secret', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await worker.fetch(req('/push?deviceId=1&uuid=a', { headers: { 'X-Catraca-Secret': 'forjado' } }), env);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://www.navefit.com/push?deviceId=1&uuid=a');
    expect(init.headers.get('X-Catraca-Secret')).toBe('segredo'); // sobrescreve o enviado pelo cliente
    expect(init.headers.get('X-Catraca-Client-Ip')).toBe('200.1.2.3');
    expect(init.redirect).toBe('manual');
  });

  it('repassa POST do Monitor com corpo e devolve o status da origem', async () => {
    const fetchMock = vi.fn(async (_u, init) => {
      expect(init.method).toBe('POST');
      expect(await new Response(init.body).text()).toBe('{"device_id":1}');
      return new Response(null, { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const res = await worker.fetch(
      req('/api/catraca/notif/tok/dao', { method: 'POST', body: '{"device_id":1}', headers: { 'Content-Type': 'application/json' } }),
      env
    );
    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toBe('https://www.navefit.com/api/catraca/notif/tok/dao');
  });

  it('caminho fora da catraca responde 404 sem chamar a origem', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await worker.fetch(req('/api/leads'), env);
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ALLOWED_IPS barra IP fora da lista e libera o da lista', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
    const e = { ...env, ALLOWED_IPS: '177.10.10.10, 200.1.2.3' };
    expect((await worker.fetch(req('/push', { ip: '9.9.9.9' }), e)).status).toBe(403);
    expect((await worker.fetch(req('/push', { ip: '200.1.2.3' }), e)).status).toBe(200);
  });
});

describe('trava do relay no modo push', () => {
  it('configWithPlainPassword não configura o relay quando modo = push', () => {
    const academy = { settings: JSON.stringify({ controlid: { enabled: true, ip: '10.0.0.1', modo: 'push' } }) };
    expect(configWithPlainPassword(academy)).toMatchObject({ configured: false, push_mode: true });
  });
});
