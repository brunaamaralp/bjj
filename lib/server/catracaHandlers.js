/**
 * Endpoints chamados PELA catraca Control iD (modo Push + Monitor).
 *
 * URLs públicas (rewrites em vercel.json → api/agent.js?route=catraca_*):
 *   GET  /api/catraca/<token>/push?deviceId=&uuid=
 *   POST /api/catraca/<token>/result?deviceId=
 *   POST /api/catraca/<token>/notifications/<tipo>
 *
 * Segurança: a catraca não envia credencial nossa. O <token> (≥ 32 caracteres, guardado só como
 * SHA-256 em catracas.token_hash) identifica UMA catraca de UMA academia, e o deviceId recebido
 * precisa ser o cadastrado. Qualquer divergência responde 404 sem detalhes e vai para o log.
 * Nenhuma resposta devolve dados além do comando da própria catraca.
 */
import {
  CATRACA_STATUS,
  CATRACA_TOKEN_MIN_LENGTH,
  MONITOR_TIPOS,
  buildPushResponse,
  decideStaleCommand,
  extractMonitorEvents,
  hashCatracaToken,
  normalizeDeviceId,
  parseJsonBody,
  parseResultBody,
  pickQuery,
  readCatracaPushSettings,
  safeJsonString,
} from '../catracaPush.js';

function logLine(level, event, data) {
  const line = JSON.stringify({ scope: 'catraca', event, ...data });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.info(line);
}

function notFound(res) {
  res.status(404).end();
}

function emptyOk(res) {
  res.status(200).end();
}

/**
 * @param {object} deps
 * @param {ReturnType<import('./catracaStore.js').createAppwriteCatracaStore>} deps.store
 * @param {() => number} [deps.now]
 * @param {ReturnType<typeof readCatracaPushSettings>} [deps.settings]
 */
export function createCatracaHandlers({ store, now = () => Date.now(), settings = readCatracaPushSettings() }) {
  /**
   * Resolve a catraca pelo token da URL e confere o deviceId.
   * @returns {Promise<object|null>}
   */
  async function resolveCatraca(req, { route, deviceIdRaw }) {
    const token = pickQuery(req, 'token');
    const ip = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
    if (token.length < CATRACA_TOKEN_MIN_LENGTH) {
      logLine('warn', 'token_invalido', { route, ip });
      return null;
    }
    const catraca = await store.findCatracaByTokenHash(hashCatracaToken(token));
    if (!catraca || catraca.ativo === false) {
      logLine('warn', 'token_desconhecido', { route, ip });
      return null;
    }
    const deviceId = normalizeDeviceId(deviceIdRaw);
    if (deviceIdRaw != null && deviceIdRaw !== '' && deviceId !== normalizeDeviceId(catraca.device_id)) {
      logLine('warn', 'device_id_divergente', {
        route,
        ip,
        catraca_id: catraca.$id,
        academy_id: catraca.academy_id,
        recebido: String(deviceIdRaw).slice(0, 32),
      });
      return null;
    }
    return catraca;
  }

  async function touch(catraca) {
    const nowMs = now();
    const last = Date.parse(catraca.ultimo_contato || '');
    if (Number.isFinite(last) && nowMs - last < settings.contatoThrottleSec * 1000) return;
    try {
      await store.touchCatraca(catraca.$id, new Date(nowMs).toISOString());
    } catch (e) {
      logLine('error', 'ultimo_contato_falhou', { catraca_id: catraca.$id, erro: e?.message });
    }
  }

  /** Comandos `enviado` sem resultado dentro do prazo voltam para a fila (ou viram `erro`). */
  async function requeueStale(catraca) {
    const nowMs = now();
    const sent = await store.listSentCommands(catraca.$id);
    for (const cmd of sent) {
      const decision = decideStaleCommand(cmd, {
        nowMs,
        resultTimeoutSec: settings.resultTimeoutSec,
        maxTentativas: settings.maxTentativas,
      });
      if (!decision) continue;
      const patch = { status: decision.status };
      if (decision.status === CATRACA_STATUS.ERRO) {
        patch.resposta = decision.resposta;
        patch.concluido_em = new Date(nowMs).toISOString();
      }
      await store.updateCommand(cmd.$id, patch);
      logLine('warn', decision.status === CATRACA_STATUS.ERRO ? 'comando_timeout_erro' : 'comando_reenfileirado', {
        catraca_id: catraca.$id,
        comando_id: cmd.$id,
        tentativas: cmd.tentativas,
      });
    }
  }

  async function pushHandler(req, res) {
    if (req.method !== 'GET') return notFound(res);
    const deviceIdRaw = pickQuery(req, 'deviceId');
    const uuid = pickQuery(req, 'uuid').slice(0, 128);
    try {
      const catraca = await resolveCatraca(req, { route: 'push', deviceIdRaw });
      if (!catraca || !deviceIdRaw) return notFound(res);

      await touch(catraca);
      await requeueStale(catraca);

      const pending = await store.listPendingCommands(catraca.$id, settings.batchMax);
      const payload = buildPushResponse(pending, { batchMax: settings.batchMax });
      if (!payload) return emptyOk(res);

      const sentAt = new Date(now()).toISOString();
      const batched = Array.isArray(payload.transactions);
      for (let i = 0; i < pending.length; i += 1) {
        const cmd = pending[i];
        await store.updateCommand(cmd.$id, {
          status: CATRACA_STATUS.ENVIADO,
          uuid,
          transaction_id: batched ? i + 1 : null,
          enviado_em: sentAt,
          tentativas: (Number(cmd.tentativas) || 0) + 1,
        });
        if (!batched) break;
      }
      logLine('info', 'push_entregue', {
        catraca_id: catraca.$id,
        academy_id: catraca.academy_id,
        uuid,
        comandos: batched ? pending.map((c) => c.$id) : [pending[0].$id],
      });
      return res.status(200).json(payload);
    } catch (e) {
      logLine('error', 'push_falhou', { erro: e?.message });
      // Corpo vazio = "nada a fazer" para a catraca; ela tenta de novo no próximo período.
      return emptyOk(res);
    }
  }

  async function resultHandler(req, res) {
    if (req.method !== 'POST') return notFound(res);
    const deviceIdRaw = pickQuery(req, 'deviceId');
    try {
      const catraca = await resolveCatraca(req, { route: 'result', deviceIdRaw });
      if (!catraca || !deviceIdRaw) return notFound(res);
      await touch(catraca);

      const parsed = parseResultBody(req.body);
      if (!parsed.uuid) {
        logLine('warn', 'result_sem_uuid', { catraca_id: catraca.$id });
        return emptyOk(res);
      }
      const cmds = await store.listCommandsByUuid(catraca.$id, parsed.uuid);
      if (!cmds.length) {
        logLine('warn', 'result_uuid_desconhecido', { catraca_id: catraca.$id, uuid: parsed.uuid });
        return emptyOk(res);
      }

      const doneAt = new Date(now()).toISOString();
      for (const item of parsed.items) {
        const cmd =
          item.transactionId != null
            ? cmds.find((c) => Number(c.transaction_id) === item.transactionId)
            : cmds.find((c) => c.status === CATRACA_STATUS.ENVIADO) || cmds[0];
        if (!cmd) {
          logLine('warn', 'result_transacao_desconhecida', {
            catraca_id: catraca.$id,
            uuid: parsed.uuid,
            transactionid: item.transactionId,
          });
          continue;
        }
        await store.updateCommand(cmd.$id, {
          status: item.ok ? CATRACA_STATUS.CONCLUIDO : CATRACA_STATUS.ERRO,
          resposta: item.resposta,
          concluido_em: doneAt,
        });
        logLine(item.ok ? 'info' : 'warn', item.ok ? 'comando_concluido' : 'comando_erro', {
          catraca_id: catraca.$id,
          academy_id: catraca.academy_id,
          comando_id: cmd.$id,
          endpoint: cmd.endpoint,
        });
      }
      // A doc diz que a resposta a /result é vazia.
      return emptyOk(res);
    } catch (e) {
      logLine('error', 'result_falhou', { erro: e?.message });
      return emptyOk(res);
    }
  }

  async function monitorHandler(req, res) {
    if (req.method !== 'POST') return notFound(res);
    const tipo = pickQuery(req, 'tipo').toLowerCase();
    if (!MONITOR_TIPOS.includes(tipo)) {
      logLine('warn', 'monitor_tipo_desconhecido', { tipo: tipo.slice(0, 40) });
      return notFound(res);
    }
    const body = parseJsonBody(req.body);
    try {
      const catraca = await resolveCatraca(req, {
        route: `notifications/${tipo}`,
        deviceIdRaw: body.device_id ?? pickQuery(req, 'deviceId'),
      });
      if (!catraca) return notFound(res);
      await touch(catraca);

      // device_is_alive chega a cada alive_interval (padrão 30 s): só atualiza o último contato.
      if (tipo === 'device_is_alive') return emptyOk(res);

      const eventos = extractMonitorEvents(tipo, body);
      for (const ev of eventos) {
        await store.createEvento({
          academy_id: catraca.academy_id,
          catraca_id: catraca.$id,
          device_id: ev.device_id || normalizeDeviceId(catraca.device_id),
          tipo: ev.tipo,
          evento: String(ev.evento || '').slice(0, 128),
          user_id: ev.user_id,
          ocorrido_em: ev.ocorrido_em || new Date(now()).toISOString(),
          payload: safeJsonString(ev.payload),
        });
      }
      logLine('info', 'monitor_recebido', {
        catraca_id: catraca.$id,
        academy_id: catraca.academy_id,
        tipo,
        eventos: eventos.length,
      });
      return emptyOk(res);
    } catch (e) {
      // Respondemos 200 mesmo assim para não travar a catraca; o erro fica no log.
      logLine('error', 'monitor_falhou', { tipo, erro: e?.message });
      return emptyOk(res);
    }
  }

  return { pushHandler, resultHandler, monitorHandler };
}

let defaultHandlers = null;

/** Instância padrão (Appwrite admin), criada sob demanda para não pesar o cold start das outras rotas. */
export async function getDefaultCatracaHandlers() {
  if (defaultHandlers) return defaultHandlers;
  const [{ databases, DB_ID }, { createAppwriteCatracaStore }] = await Promise.all([
    import('./academyAccess.js'),
    import('./catracaStore.js'),
  ]);
  defaultHandlers = createCatracaHandlers({ store: createAppwriteCatracaStore({ databases, dbId: DB_ID }) });
  return defaultHandlers;
}

/** Dispatcher para api/agent.js (route = catraca_push | catraca_result | catraca_monitor). */
export async function catracaRouteHandler(req, res, route) {
  const h = await getDefaultCatracaHandlers();
  if (route === 'catraca_push') return h.pushHandler(req, res);
  if (route === 'catraca_result') return h.resultHandler(req, res);
  if (route === 'catraca_monitor') return h.monitorHandler(req, res);
  return notFound(res);
}
