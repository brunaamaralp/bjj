/**
 * Simula a catraca Control iD falando com o Nave (modo Push + Monitor) através do Worker
 * (que adiciona X-Catraca-Secret). Usa um store em memória com a mesma interface de
 * createAppwriteCatracaStore.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCatracaHandlers } from '../catracaHandlers.js';
import { createCatracaCommandService } from '../catracaCommands.js';
import { memoryStore } from './catracaMemoryStore.js';
import { buildPushResponse, extractMonitorEvents, parseResultBody, secretMatches } from '../../catracaPush.js';

const SECRET = 's'.repeat(40);
const MONITOR_TOKEN = 'm'.repeat(40);
const DEVICE = '478435';
const OTHER_DEVICE = '999';

function mockRes() {
  const res = { statusCode: 200, body: undefined, ended: false };
  res.status = (c) => {
    res.statusCode = c;
    return res;
  };
  res.json = (b) => {
    res.body = b;
    res.ended = true;
    return res;
  };
  res.end = () => {
    res.ended = true;
    return res;
  };
  return res;
}

const baseSettings = {
  resultTimeoutSec: 120,
  maxTentativas: 3,
  batchMax: 1,
  contatoThrottleSec: 0,
  pendentesMax: 20,
  academiaCacheSec: 60,
};

describe('catraca Push + Monitor', () => {
  let store;
  let clock;
  let h;
  let svc;
  let catraca;
  let settings;

  const build = () => {
    h = createCatracaHandlers({
      store,
      now: () => clock,
      settings,
      secrets: () => ({ secret: SECRET, monitorToken: MONITOR_TOKEN }),
    });
  };

  beforeEach(async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    store = memoryStore({ modos: { acad_1: 'push', acad_2: 'push' } });
    clock = Date.parse('2026-12-08T12:00:00Z');
    settings = { ...baseSettings };
    build();
    svc = createCatracaCommandService(store);
    catraca = await store.createCatraca({ academy_id: 'acad_1', device_id: DEVICE, nome: 'Recepção', status: 'ativa' });
    await store.createCatraca({ academy_id: 'acad_2', device_id: OTHER_DEVICE, nome: 'Outra academia', status: 'ativa' });
  });

  const headers = (extra = {}) => ({ 'x-catraca-secret': SECRET, ...extra });
  const push = (q = {}, hdr = headers()) => {
    const res = mockRes();
    return h.pushHandler({ method: 'GET', query: { deviceId: DEVICE, uuid: 'u-1', ...q }, headers: hdr }, res).then(() => res);
  };
  const result = (body, q = {}, hdr = headers()) => {
    const res = mockRes();
    return h.resultHandler({ method: 'POST', query: { deviceId: DEVICE, ...q }, body, headers: hdr }, res).then(() => res);
  };
  const monitor = (evento, body, q = {}, hdr = headers()) => {
    const res = mockRes();
    return h
      .monitorHandler({ method: 'POST', query: { token: MONITOR_TOKEN, evento, ...q }, body, headers: hdr }, res)
      .then(() => res);
  };

  it('GET /push sem comandos responde 200 com corpo vazio e atualiza o último contato', async () => {
    const res = await push();
    expect(res.statusCode).toBe(200);
    expect(res.body).toBeUndefined();
    expect(res.ended).toBe(true);
    expect(store.catracas[0].ultimo_contato).toBe('2026-12-08T12:00:00.000Z');
  });

  it('último contato respeita o throttle', async () => {
    settings.contatoThrottleSec = 30;
    build();
    await push();
    clock += 5_000;
    await push();
    expect(store.catracas[0].ultimo_contato).toBe('2026-12-08T12:00:00.000Z');
    clock += 30_000;
    await push();
    expect(store.catracas[0].ultimo_contato).toBe('2026-12-08T12:00:35.000Z');
  });

  it('GET /push com comando na fila entrega liberarGiro e marca enviado', async () => {
    const cmd = await svc.liberarGiro(catraca, 'clockwise');
    const res = await push({ uuid: 'push-abc' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      verb: 'POST',
      endpoint: 'execute_actions',
      body: { actions: [{ action: 'catra', parameters: 'allow=clockwise' }] },
      contentType: 'application/json',
    });
    const saved = await store.getCommand(cmd.$id);
    expect(saved.status).toBe('enviado');
    expect(saved.uuid).toBe('push-abc');
    expect(saved.tentativas).toBe(1);
  });

  it('POST /result de sucesso conclui o comando e responde vazio', async () => {
    const cmd = await svc.liberarGiro(catraca, 'both');
    await push({ uuid: 'push-ok' });
    const res = await result({ uuid: 'push-ok', endpoint: 'execute_actions', response: {} });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBeUndefined();
    const saved = await store.getCommand(cmd.$id);
    expect(saved.status).toBe('concluido');
    expect(saved.concluido_em).toBeTruthy();
  });

  it('POST /result de erro marca erro e guarda a mensagem', async () => {
    const cmd = await svc.removerAluno(catraca, 42);
    await push({ uuid: 'push-err' });
    const res = await result({ uuid: 'push-err', endpoint: 'destroy_objects', error: 'Objeto não encontrado' });
    expect(res.statusCode).toBe(200);
    const saved = await store.getCommand(cmd.$id);
    expect(saved.status).toBe('erro');
    expect(JSON.parse(saved.resposta)).toEqual({ error: 'Objeto não encontrado' });
  });

  it('POST /result com uuid só na query string conclui o comando', async () => {
    const cmd = await svc.liberarGiro(catraca);
    await push({ uuid: 'q-uuid' });
    await result({ endpoint: 'execute_actions', response: {} }, { uuid: 'q-uuid' });
    expect((await store.getCommand(cmd.$id)).status).toBe('concluido');
  });

  it('POST /result sem uuid fecha o único comando enviado (comportamento da iDBlock real)', async () => {
    const cmd = await svc.liberarGiro(catraca);
    await push({ uuid: 'sem-uuid' });
    const res = await result({ endpoint: 'execute_actions', response: {} });
    expect(res.statusCode).toBe(200);
    expect((await store.getCommand(cmd.$id)).status).toBe('concluido');
  });

  it('POST /result sem uuid não fecha nada quando há mais de um enviado', async () => {
    settings.batchMax = 5;
    build();
    await svc.liberarGiro(catraca);
    await svc.liberarGiro(catraca);
    await push({ uuid: 'lote' });
    await result({ endpoint: 'execute_actions', response: {} });
    expect(store.comandos.map((c) => c.status)).toEqual(['enviado', 'enviado']);
  });

  it('lote: /push entrega transactions e /result com transactions_results fecha cada comando', async () => {
    settings.batchMax = 5;
    build();
    const c1 = await svc.liberarGiro(catraca, 'clockwise');
    const c2 = await svc.cadastrarAluno(catraca, { userId: 7, name: 'Ana' });
    const res = await push({ uuid: 'lote-1' });
    expect(res.body.transactions).toHaveLength(2);
    expect(res.body.transactions.map((t) => [t.transactionid, t.endpoint])).toEqual([
      [1, 'execute_actions'],
      [2, 'create_objects'],
    ]);
    await result({
      uuid: 'lote-1',
      transactions_results: [
        { transactionid: 1, success: true, response: '{}' },
        { transactionid: 2, success: false, response: 'falhou' },
      ],
    });
    expect((await store.getCommand(c1.$id)).status).toBe('concluido');
    expect((await store.getCommand(c2.$id)).status).toBe('erro');
  });

  it('comando enviado sem resultado volta para a fila e, no limite, vira erro', async () => {
    const cmd = await svc.liberarGiro(catraca);
    await push({ uuid: 'p1' });
    clock += 121_000;
    await push({ uuid: 'p2' }); // reenfileira e reenvia (tentativa 2)
    expect((await store.getCommand(cmd.$id)).tentativas).toBe(2);
    clock += 121_000;
    await push({ uuid: 'p3' }); // tentativa 3
    clock += 121_000;
    const res = await push({ uuid: 'p4' }); // excedeu o limite
    const saved = await store.getCommand(cmd.$id);
    expect(saved.status).toBe('erro');
    expect(saved.resposta).toContain('timeout');
    expect(res.body).toBeUndefined();
  });

  it('Monitor: evento dao de acesso é salvo com os campos principais e responde 200', async () => {
    const body = {
      object_changes: [
        {
          object: 'access_logs',
          type: 'inserted',
          values: { id: '519', time: '1764849600', event: '7', device_id: DEVICE, user_id: '1001', portal_id: '1' },
        },
      ],
      device_id: Number(DEVICE),
    };
    const res = await monitor('dao', body);
    expect(res.statusCode).toBe(200);
    expect(store.eventos).toHaveLength(1);
    expect(store.eventos[0]).toMatchObject({
      academy_id: 'acad_1',
      catraca_id: catraca.$id,
      device_id: DEVICE,
      tipo: 'dao',
      evento: 'access_logs:7',
      user_id: 1001,
      ocorrido_em: new Date(1764849600 * 1000).toISOString(),
    });
    expect(JSON.parse(store.eventos[0].payload).object_change.values.user_id).toBe('1001');
  });

  it('Monitor: acesso concedido (access_logs:7) registra presença depois da resposta', async () => {
    const chamadas = [];
    const adiados = [];
    h = createCatracaHandlers({
      store,
      now: () => clock,
      settings,
      secrets: () => ({ secret: SECRET, monitorToken: MONITOR_TOKEN }),
      onAcessoConcedido: async (a) => {
        chamadas.push(a);
        return { leadId: 'aluno_1', name: 'Fulano' };
      },
      defer: (p) => adiados.push(p),
    });
    const ch = (event, userId, id) => ({
      object: 'access_logs',
      type: 'inserted',
      values: { id, time: '1764849600', event, device_id: DEVICE, user_id: userId, portal_id: '1' },
    });
    const res = await monitor('dao', {
      object_changes: [ch('7', '22', '8136'), ch('10', '0', '8139'), ch('13', '22', '8137'), ch('7', '0', '8140')],
      device_id: Number(DEVICE),
    });
    expect(res.statusCode).toBe(200);
    expect(store.eventos).toHaveLength(4);
    await Promise.all(adiados);
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]).toMatchObject({
      academyId: 'acad_1',
      userId: 22,
      logId: `push:${DEVICE}:8136`,
      portalId: '1',
      ocorridoEm: new Date(1764849600 * 1000).toISOString(),
    });
  });

  it('Monitor: falha ao registrar presença não derruba a resposta', async () => {
    const adiados = [];
    h = createCatracaHandlers({
      store,
      now: () => clock,
      settings,
      secrets: () => ({ secret: SECRET, monitorToken: MONITOR_TOKEN }),
      onAcessoConcedido: async () => {
        throw new Error('appwrite fora');
      },
      defer: (p) => adiados.push(p),
    });
    const res = await monitor('dao', {
      object_changes: [
        { object: 'access_logs', type: 'inserted', values: { id: '1', time: '1764849600', event: '7', user_id: '3' } },
      ],
      device_id: Number(DEVICE),
    });
    expect(res.statusCode).toBe(200);
    await expect(Promise.all(adiados)).resolves.toBeDefined();
  });

  it('Monitor: catra_event é salvo na catraca certa', async () => {
    const res = await monitor('catra_event', {
      event: { type: 7, name: 'TURN LEFT', time: 1764849600 },
      device_id: Number(DEVICE),
      time: 1764849600,
    });
    expect(res.statusCode).toBe(200);
    expect(store.eventos[0]).toMatchObject({ tipo: 'catra_event', evento: 'TURN LEFT', catraca_id: catraca.$id });
  });

  it('Monitor: device_is_alive só atualiza o último contato', async () => {
    const res = await monitor('device_is_alive', { access_logs: 3, device_id: Number(DEVICE), time: 1 });
    expect(res.statusCode).toBe(200);
    expect(store.eventos).toHaveLength(0);
    expect(store.catracas[0].ultimo_contato).toBeTruthy();
  });

  describe('deviceId desconhecido / pendente', () => {
    it('/push com deviceId desconhecido cria registro pendente e responde vazio', async () => {
      const res = await push({ deviceId: '123456' });
      expect(res.statusCode).toBe(200);
      expect(res.body).toBeUndefined();
      const novo = await store.findCatracaByDeviceId('123456');
      expect(novo).toMatchObject({ status: 'pendente', academy_id: null });
    });

    it('não cria mais pendentes depois do limite', async () => {
      settings.pendentesMax = 2;
      build();
      await push({ deviceId: '1' });
      await push({ deviceId: '2' });
      await push({ deviceId: '3' });
      expect(store.catracas.filter((c) => c.status === 'pendente')).toHaveLength(2);
      expect(await store.findCatracaByDeviceId('3')).toBeNull();
    });

    it('catraca pendente nunca recebe comandos, mesmo com fila', async () => {
      await push({ deviceId: '555' });
      const pend = await store.findCatracaByDeviceId('555');
      // Comando enfileirado indevidamente (ex.: script) para uma catraca pendente.
      await svc.liberarGiro({ ...pend, academy_id: 'acad_1' });
      const res = await push({ deviceId: '555' });
      expect(res.body).toBeUndefined();
      expect(store.comandos[0].status).toBe('pendente');
    });

    it('Monitor de catraca pendente ou desconhecida responde 200 sem gravar', async () => {
      await push({ deviceId: '555' });
      const r1 = await monitor('catra_event', { device_id: 555, event: { name: 'TURN LEFT' } });
      const r2 = await monitor('catra_event', { device_id: 777, event: { name: 'TURN LEFT' } });
      expect(r1.statusCode).toBe(200);
      expect(r2.statusCode).toBe(200);
      expect(store.eventos).toHaveLength(0);
      expect(await store.findCatracaByDeviceId('777')).toBeNull(); // Monitor não cria pendente
    });

    it('/result de deviceId desconhecido responde 200 sem alterar nada', async () => {
      const res = await result({ uuid: 'x', endpoint: 'execute_actions', response: {} }, { deviceId: '888' });
      expect(res.statusCode).toBe(200);
      expect(await store.findCatracaByDeviceId('888')).toBeNull();
    });
  });

  describe('modo da academia', () => {
    it('academia no modo relay: catraca ativa não recebe comandos e eventos não são gravados', async () => {
      store.modos.acad_1 = 'relay';
      build();
      await svc.liberarGiro(catraca);
      const res = await push();
      expect(res.body).toBeUndefined();
      expect(store.comandos[0].status).toBe('pendente');
      await monitor('catra_event', { device_id: Number(DEVICE), event: { name: 'TURN LEFT' } });
      expect(store.eventos).toHaveLength(0);
    });
  });

  describe('segurança', () => {
    it('chamada sem o cabeçalho secreto responde 401 e não toca em nada', async () => {
      await svc.liberarGiro(catraca);
      const r1 = await push({}, {});
      const r2 = await result({ uuid: 'u', response: {} }, {}, {});
      const r3 = await monitor('dao', { device_id: Number(DEVICE) }, {}, {});
      expect([r1.statusCode, r2.statusCode, r3.statusCode]).toEqual([401, 401, 401]);
      expect(store.comandos[0].status).toBe('pendente');
      expect(store.catracas[0].ultimo_contato).toBeUndefined();
    });

    it('cabeçalho secreto errado responde 401', async () => {
      const res = await push({}, { 'x-catraca-secret': 'errado' });
      expect(res.statusCode).toBe(401);
    });

    it('sem CATRACA_SECRET configurado, nada passa', async () => {
      h = createCatracaHandlers({ store, now: () => clock, settings, secrets: () => ({ secret: '', monitorToken: '' }) });
      const res = await push({}, { 'x-catraca-secret': '' });
      expect(res.statusCode).toBe(401);
    });

    it('/push sem deviceId responde 400', async () => {
      const res = await push({ deviceId: '' });
      expect(res.statusCode).toBe(400);
    });

    it('result com uuid de outra catraca não altera comandos', async () => {
      const cmd = await svc.liberarGiro(catraca);
      await push({ uuid: 'shared' });
      await result({ uuid: 'shared', endpoint: 'execute_actions', error: 'x' }, { deviceId: OTHER_DEVICE });
      expect((await store.getCommand(cmd.$id)).status).toBe('enviado');
    });

    it('catraca de outra academia não recebe comandos desta', async () => {
      await svc.liberarGiro(catraca);
      const res = await push({ deviceId: OTHER_DEVICE });
      expect(res.body).toBeUndefined();
      expect(store.comandos[0].status).toBe('pendente');
    });

    it('Monitor com token errado responde 404 e não grava', async () => {
      const res = await monitor('dao', { device_id: Number(DEVICE) }, { token: 'x'.repeat(40) });
      expect(res.statusCode).toBe(404);
      expect(store.eventos).toHaveLength(0);
    });

    it('Monitor com nome de evento inválido responde 404', async () => {
      const res = await monitor('../../etc', {});
      expect(res.statusCode).toBe(404);
    });
  });
});

describe('catracaPush helpers', () => {
  it('secretMatches compara e recusa segredo esperado vazio', () => {
    expect(secretMatches('abc', 'abc')).toBe(true);
    expect(secretMatches('abd', 'abc')).toBe(false);
    expect(secretMatches('', '')).toBe(false);
  });

  it('monta lote transactions quando batchMax > 1', () => {
    const out = buildPushResponse(
      [
        { endpoint: 'execute_actions', body: '{"a":1}' },
        { endpoint: 'create_objects', body: '{"b":2}' },
      ],
      { batchMax: 5 }
    );
    expect(out.transactions.map((t) => t.transactionid)).toEqual([1, 2]);
    expect(out.transactions[1]).toMatchObject({ verb: 'POST', endpoint: 'create_objects', body: { b: 2 } });
  });

  it('interpreta transactions_results', () => {
    const parsed = parseResultBody({
      uuid: 'u',
      transactions_results: [
        { transactionid: 1, success: true, response: '{}' },
        { transactionid: 2, success: false, response: 'falhou' },
      ],
    });
    expect(parsed.items.map((i) => [i.transactionId, i.ok])).toEqual([
      [1, true],
      [2, false],
    ]);
  });

  it('converte o horário local da catraca (Brasília) para UTC', () => {
    // Observado na catraca real: time 1796768530 = 22:22:10 de Brasília marcado como UTC.
    const [ev] = extractMonitorEvents(
      'catra_event',
      { event: { type: 9, name: 'GIVE UP', time: 1796768530 }, device_id: 1, time: 1796768530 },
      { deviceUtcOffsetMin: -180 }
    );
    expect(ev.ocorrido_em).toBe('2026-12-09T01:22:10.000Z');
  });

  it('extrai nome do catra_event', () => {
    const [ev] = extractMonitorEvents('catra_event', {
      event: { type: 7, name: 'TURN LEFT', time: 1484126902, uuid: 'x' },
      device_id: 935107,
      time: 1484126902,
    });
    expect(ev).toMatchObject({ evento: 'TURN LEFT', device_id: '935107' });
  });
});

describe('serviço de comandos', () => {
  const cat = { $id: 'c1', academy_id: 'a1' };

  it('valida sentido e campos', async () => {
    const svc = createCatracaCommandService(memoryStore());
    expect(() => svc.liberarGiro(cat, 'left')).toThrow();
    await expect(svc.cadastrarCartao(cat, { userId: 1, value: '528281023086' })).resolves.toMatchObject({
      endpoint: 'create_objects',
      user_id: 1,
      body: JSON.stringify({ object: 'cards', values: [{ value: 528281023086, user_id: 1 }] }),
    });
  });

  it('bloquear/desbloquear por end_time (principal)', async () => {
    const svc = createCatracaCommandService(memoryStore());
    await expect(svc.bloquearAluno(cat, 5, { nowMs: 1_000_000_000_000 })).resolves.toMatchObject({
      endpoint: 'modify_objects',
      body: JSON.stringify({ object: 'users', values: { end_time: 999_999_940 }, where: { users: { id: 5 } } }),
    });
    await expect(svc.desbloquearAluno(cat, 5)).resolves.toMatchObject({
      endpoint: 'modify_objects',
      body: JSON.stringify({ object: 'users', values: { end_time: 0 }, where: { users: { id: 5 } } }),
    });
  });

  it('bloquear/desbloquear por user_groups (fallback) exige group_id', async () => {
    const svc = createCatracaCommandService(memoryStore());
    expect(() => svc.bloquearAluno(cat, 5, { metodo: 'user_groups' })).toThrow(/group_id/);
    await expect(svc.bloquearAluno(cat, 5, { metodo: 'user_groups', groupId: 3 })).resolves.toMatchObject({
      endpoint: 'destroy_objects',
      body: JSON.stringify({ object: 'user_groups', where: { user_groups: { user_id: 5, group_id: 3 } } }),
    });
    await expect(svc.desbloquearAluno(cat, 5, { metodo: 'user_groups', groupId: 3 })).resolves.toMatchObject({
      endpoint: 'create_objects',
      body: JSON.stringify({ object: 'user_groups', values: [{ user_id: 5, group_id: 3 }] }),
    });
  });

  it('dedupe não duplica comando pendente igual', async () => {
    const store = memoryStore();
    const svc = createCatracaCommandService(store);
    await svc.bloquearAluno(cat, 5, { dedupe: true, origem: 'acesso:bloquear' });
    await svc.bloquearAluno(cat, 5, { dedupe: true, origem: 'acesso:bloquear' });
    expect(store.comandos).toHaveLength(1);
  });
});
