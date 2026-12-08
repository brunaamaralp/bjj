/**
 * Simula a catraca Control iD falando com o Nave (modo Push + Monitor).
 * Usa um store em memória com a mesma interface de createAppwriteCatracaStore.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCatracaHandlers } from '../catracaHandlers.js';
import { createCatracaCommandService } from '../catracaCommands.js';
import { buildPushResponse, extractMonitorEvents, hashCatracaToken, parseResultBody } from '../../catracaPush.js';

const TOKEN = 'a'.repeat(64);
const OTHER_TOKEN = 'b'.repeat(64);

function memoryStore() {
  const catracas = [];
  const comandos = [];
  const eventos = [];
  let seq = 0;
  const id = (p) => `${p}_${++seq}`;
  return {
    catracas,
    comandos,
    eventos,
    async findCatracaByTokenHash(h) {
      return catracas.find((c) => c.token_hash === h) || null;
    },
    async getCatraca(cid) {
      return catracas.find((c) => c.$id === cid) || null;
    },
    async createCatraca(data) {
      const doc = { $id: id('cat'), ...data };
      catracas.push(doc);
      return doc;
    },
    async touchCatraca(cid, iso) {
      const c = catracas.find((x) => x.$id === cid);
      c.ultimo_contato = iso;
    },
    async listSentCommands(cid) {
      return comandos.filter((c) => c.catraca_id === cid && c.status === 'enviado');
    },
    async listPendingCommands(cid, limit = 1) {
      return comandos.filter((c) => c.catraca_id === cid && c.status === 'pendente').slice(0, limit);
    },
    async listCommandsByUuid(cid, uuid) {
      return comandos.filter((c) => c.catraca_id === cid && c.uuid === uuid);
    },
    async getCommand(cid) {
      return comandos.find((c) => c.$id === cid) || null;
    },
    async createCommand(data) {
      const doc = { $id: id('cmd'), ...data };
      comandos.push(doc);
      return doc;
    },
    async updateCommand(cid, patch) {
      Object.assign(comandos.find((c) => c.$id === cid), patch);
    },
    async createEvento(data) {
      const doc = { $id: id('evt'), ...data };
      eventos.push(doc);
      return doc;
    },
  };
}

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

const settings = { resultTimeoutSec: 120, maxTentativas: 3, batchMax: 1, contatoThrottleSec: 30 };

describe('catraca Push + Monitor', () => {
  let store;
  let clock;
  let h;
  let svc;
  let catraca;

  beforeEach(async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    store = memoryStore();
    clock = Date.parse('2026-12-08T12:00:00Z');
    h = createCatracaHandlers({ store, now: () => clock, settings });
    svc = createCatracaCommandService(store);
    catraca = await store.createCatraca({
      academy_id: 'acad_1',
      device_id: '478435',
      nome: 'Recepção',
      token_hash: hashCatracaToken(TOKEN),
      ativo: true,
    });
    await store.createCatraca({
      academy_id: 'acad_2',
      device_id: '999',
      nome: 'Outra academia',
      token_hash: hashCatracaToken(OTHER_TOKEN),
      ativo: true,
    });
  });

  const push = (q = {}) => {
    const res = mockRes();
    return h
      .pushHandler({ method: 'GET', query: { token: TOKEN, deviceId: '478435', uuid: 'u-1', ...q }, headers: {} }, res)
      .then(() => res);
  };
  const result = (body, q = {}) => {
    const res = mockRes();
    return h
      .resultHandler({ method: 'POST', query: { token: TOKEN, deviceId: '478435', ...q }, body, headers: {} }, res)
      .then(() => res);
  };

  it('GET /push sem comandos responde vazio e atualiza o último contato', async () => {
    const res = await push();
    expect(res.statusCode).toBe(200);
    expect(res.body).toBeUndefined();
    expect(res.ended).toBe(true);
    expect(store.catracas[0].ultimo_contato).toBe('2026-12-08T12:00:00.000Z');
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

  it('POST /result de sucesso conclui o comando', async () => {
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
    const cmd = await svc.removerUsuario(catraca, 42);
    await push({ uuid: 'push-err' });
    await result({ uuid: 'push-err', endpoint: 'destroy_objects', error: 'Objeto não encontrado' });
    const saved = await store.getCommand(cmd.$id);
    expect(saved.status).toBe('erro');
    expect(JSON.parse(saved.resposta)).toEqual({ error: 'Objeto não encontrado' });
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

  it('Monitor: evento dao de acesso é salvo com campos principais e responde 200', async () => {
    const body = {
      object_changes: [
        {
          object: 'access_logs',
          type: 'inserted',
          values: { id: '519', time: '1764849600', event: '7', device_id: '478435', user_id: '1001', portal_id: '1' },
        },
      ],
      device_id: 478435,
    };
    const res = mockRes();
    await h.monitorHandler({ method: 'POST', query: { token: TOKEN, tipo: 'dao' }, body, headers: {} }, res);
    expect(res.statusCode).toBe(200);
    expect(store.eventos).toHaveLength(1);
    expect(store.eventos[0]).toMatchObject({
      academy_id: 'acad_1',
      catraca_id: catraca.$id,
      device_id: '478435',
      tipo: 'dao',
      evento: 'access_logs:7',
      user_id: 1001,
      ocorrido_em: new Date(1764849600 * 1000).toISOString(),
    });
    expect(JSON.parse(store.eventos[0].payload).object_change.values.user_id).toBe('1001');
  });

  it('Monitor: device_is_alive só atualiza o último contato', async () => {
    const res = mockRes();
    await h.monitorHandler(
      { method: 'POST', query: { token: TOKEN, tipo: 'device_is_alive' }, body: { access_logs: 3, device_id: 478435, time: 1 }, headers: {} },
      res
    );
    expect(res.statusCode).toBe(200);
    expect(store.eventos).toHaveLength(0);
    expect(store.catracas[0].ultimo_contato).toBeTruthy();
  });

  describe('segurança', () => {
    it('token desconhecido responde 404', async () => {
      const res = await push({ token: 'c'.repeat(64) });
      expect(res.statusCode).toBe(404);
    });

    it('deviceId diferente do cadastrado responde 404 e não entrega comando', async () => {
      await svc.liberarGiro(catraca);
      const res = await push({ deviceId: '999' });
      expect(res.statusCode).toBe(404);
      expect(store.comandos[0].status).toBe('pendente');
    });

    it('token de outra academia não acessa comandos desta catraca', async () => {
      await svc.liberarGiro(catraca);
      const res = await push({ token: OTHER_TOKEN, deviceId: '999' });
      expect(res.statusCode).toBe(200);
      expect(res.body).toBeUndefined();
      expect(store.comandos[0].status).toBe('pendente');
    });

    it('result com uuid de outra catraca não altera comandos', async () => {
      const cmd = await svc.liberarGiro(catraca);
      await push({ uuid: 'shared' });
      const res = mockRes();
      await h.resultHandler(
        { method: 'POST', query: { token: OTHER_TOKEN, deviceId: '999' }, body: { uuid: 'shared', endpoint: 'execute_actions', error: 'x' }, headers: {} },
        res
      );
      expect((await store.getCommand(cmd.$id)).status).toBe('enviado');
    });

    it('Monitor com device_id divergente responde 404 e não grava', async () => {
      const res = mockRes();
      await h.monitorHandler(
        { method: 'POST', query: { token: TOKEN, tipo: 'catra_event' }, body: { device_id: 1, event: { name: 'TURN LEFT' } }, headers: {} },
        res
      );
      expect(res.statusCode).toBe(404);
      expect(store.eventos).toHaveLength(0);
    });

    it('tipo de notificação desconhecido responde 404', async () => {
      const res = mockRes();
      await h.monitorHandler({ method: 'POST', query: { token: TOKEN, tipo: '../../etc' }, body: {}, headers: {} }, res);
      expect(res.statusCode).toBe(404);
    });
  });
});

describe('catracaPush helpers', () => {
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
  it('valida sentido e campos', async () => {
    const svc = createCatracaCommandService(memoryStore());
    const cat = { $id: 'c1', academy_id: 'a1' };
    expect(() => svc.liberarGiro(cat, 'left')).toThrow();
    await expect(svc.cadastrarCartao(cat, { userId: 1, value: '528281023086' })).resolves.toMatchObject({
      endpoint: 'create_objects',
      body: JSON.stringify({ object: 'cards', values: [{ value: 528281023086, user_id: 1 }] }),
    });
    await expect(svc.bloquearUsuario(cat, 5, { nowMs: 1_000_000_000_000 })).resolves.toMatchObject({
      endpoint: 'modify_objects',
      body: JSON.stringify({ object: 'users', values: { end_time: 999_999_940 }, where: { users: { id: 5 } } }),
    });
  });
});
