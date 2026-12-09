/**
 * Endpoints chamados PELA catraca Control iD (modo Push + Monitor).
 *
 * A catraca chama http://catraca.navefit.com (Cloudflare Worker), que repassa para https://www.navefit.com
 * adicionando o cabeçalho X-Catraca-Secret. Rewrites em vercel.json → api/agent.js?route=catraca_*:
 *   GET  /push?deviceId=&uuid=        (e /api/catraca/push)
 *   POST /result?deviceId=            (e /api/catraca/result)
 *   POST /api/catraca/notif/<CATRACA_MONITOR_TOKEN>/<evento>
 *
 * Segurança (em camadas, porque o Worker adiciona o segredo em TODA requisição que passa por ele):
 *  1. X-Catraca-Secret = CATRACA_SECRET (barra quem chama www.navefit.com direto). Falha → 401.
 *  2. Monitor: token do caminho = CATRACA_MONITOR_TOKEN. Falha → 404.
 *  3. deviceId precisa ser de uma catraca `ativa`, ligada a uma academia em modo `push`.
 *     deviceId desconhecido no /push vira registro `pendente` (no máximo CATRACA_PENDENTES_MAX);
 *     pendente nunca recebe comando e seus eventos não são gravados.
 *  4. Allowlist opcional de IPs no Worker (ALLOWED_IPS).
 * Cada consulta filtra por catraca_id: uma catraca nunca vê dados de outra academia.
 */
import {
  CATRACA_DEVICE_STATUS,
  CATRACA_SECRET_HEADER,
  CATRACA_STATUS,
  MONITOR_EVENTO_RE,
  MONITOR_TIPOS,
  acessoConcedidoDe,
  buildPushResponse,
  decideStaleCommand,
  extractMonitorEvents,
  normalizeDeviceId,
  parseJsonBody,
  parseResultBody,
  pickHeader,
  pickQuery,
  readCatracaPushSettings,
  safeJsonString,
  secretMatches,
} from '../catracaPush.js';

function logLine(level, event, data) {
  const line = JSON.stringify({ scope: 'catraca', event, ...data });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.info(line);
}

/** IP da catraca para log: o Worker repassa em X-Catraca-Client-Ip (só confiável após o segredo). */
function clientIp(req) {
  return (
    pickHeader(req, 'x-catraca-client-ip') ||
    pickHeader(req, 'cf-connecting-ip') ||
    String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim()
  ).slice(0, 64);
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
 * @param {() => { secret: string, monitorToken: string }} [deps.secrets] lidos a cada chamada (env)
 */
export function createCatracaHandlers({
  store,
  now = () => Date.now(),
  settings = readCatracaPushSettings(),
  secrets = () => ({
    secret: process.env.CATRACA_SECRET || '',
    monitorToken: process.env.CATRACA_MONITOR_TOKEN || '',
  }),
  /** Registra presença de um acesso concedido: ({ academyId, catraca, userId, logId, ocorridoEm, portalId }). */
  onAcessoConcedido = null,
  /** Mantém trabalho vivo depois da resposta (waitUntil na Vercel). */
  defer = (p) => {
    void p;
  },
}) {
  const modoCache = new Map();

  /** Cabeçalho secreto do Worker. Responde 401 e devolve false se não bater. */
  function checkSecret(req, res, route) {
    const { secret } = secrets();
    if (!secret) {
      logLine('error', 'secret_nao_configurado', { route });
      res.status(401).end();
      return false;
    }
    if (!secretMatches(pickHeader(req, CATRACA_SECRET_HEADER), secret)) {
      logLine('warn', 'secret_invalido', { route, ip: clientIp(req) });
      res.status(401).end();
      return false;
    }
    return true;
  }

  async function academyModo(academyId) {
    const nowMs = now();
    const hit = modoCache.get(academyId);
    if (hit && hit.exp > nowMs) return hit.modo;
    const modo = await store.getAcademyModo(academyId);
    modoCache.set(academyId, { modo, exp: nowMs + settings.academiaCacheSec * 1000 });
    return modo;
  }

  async function touch(catraca) {
    const nowMs = now();
    const last = Date.parse(catraca.ultimo_contato || '');
    if (Number.isFinite(last) && nowMs - last < settings.contatoThrottleSec * 1000) return;
    try {
      await store.touchCatraca(catraca.$id, new Date(nowMs).toISOString());
      catraca.ultimo_contato = new Date(nowMs).toISOString();
    } catch (e) {
      logLine('error', 'ultimo_contato_falhou', { catraca_id: catraca.$id, erro: e?.message });
    }
  }

  /** deviceId desconhecido no /push: cria registro `pendente` até o limite configurado. */
  async function registerPending(deviceId, req) {
    const ip = clientIp(req);
    const total = await store.countCatracasPendentes();
    if (total >= settings.pendentesMax) {
      logLine('warn', 'pendentes_limite', { device_id: deviceId, ip, limite: settings.pendentesMax });
      return;
    }
    try {
      await store.createCatraca({
        device_id: deviceId,
        academy_id: null,
        nome: `Pendente ${deviceId}`.slice(0, 128),
        local: ip ? `IP ${ip}` : null,
        status: CATRACA_DEVICE_STATUS.PENDENTE,
        ultimo_contato: new Date(now()).toISOString(),
      });
      logLine('warn', 'catraca_pendente_criada', { device_id: deviceId, ip });
    } catch (e) {
      // Índice único em device_id: duas chamadas simultâneas, a segunda falha. Sem problema.
      logLine('warn', 'catraca_pendente_falhou', { device_id: deviceId, erro: e?.message });
    }
  }

  /**
   * Resolve a catraca apta a operar: cadastrada, `ativa`, com academia em modo `push`.
   * @returns {Promise<{ catraca: object|null, motivo: string }>}
   */
  async function resolveAtiva(deviceId, { route, req, criarPendente = false, tocar = true }) {
    const catraca = await store.findCatracaByDeviceId(deviceId);
    if (!catraca) {
      logLine('warn', 'device_id_desconhecido', { route, device_id: deviceId, ip: clientIp(req) });
      if (criarPendente) await registerPending(deviceId, req);
      return { catraca: null, motivo: 'desconhecida' };
    }
    if (tocar) await touch(catraca);
    if (catraca.status !== CATRACA_DEVICE_STATUS.ATIVA || !catraca.academy_id) {
      logLine('info', 'catraca_nao_ativa', { route, catraca_id: catraca.$id, status: catraca.status });
      return { catraca: null, motivo: 'pendente' };
    }
    const modo = await academyModo(catraca.academy_id);
    if (modo !== 'push') {
      logLine('warn', 'academia_fora_do_modo_push', {
        route,
        catraca_id: catraca.$id,
        academy_id: catraca.academy_id,
        modo,
      });
      return { catraca: null, motivo: 'modo' };
    }
    return { catraca, motivo: 'ok' };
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
    if (!checkSecret(req, res, 'push')) return;
    const deviceId = normalizeDeviceId(pickQuery(req, 'deviceId'));
    const uuid = pickQuery(req, 'uuid').slice(0, 128);
    if (!deviceId) {
      logLine('warn', 'device_id_invalido', { route: 'push', ip: clientIp(req) });
      return res.status(400).end();
    }
    try {
      const { catraca } = await resolveAtiva(deviceId, { route: 'push', req, criarPendente: true });
      // Pendente, desconhecida ou fora do modo push: nunca recebe comando.
      if (!catraca) return emptyOk(res);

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
      logLine('error', 'push_falhou', { device_id: deviceId, erro: e?.message });
      // Corpo vazio = "nada a fazer" para a catraca; ela tenta de novo no próximo período.
      return emptyOk(res);
    }
  }

  async function resultHandler(req, res) {
    if (req.method !== 'POST') return notFound(res);
    if (!checkSecret(req, res, 'result')) return;
    const deviceId = normalizeDeviceId(pickQuery(req, 'deviceId'));
    if (!deviceId) {
      logLine('warn', 'device_id_invalido', { route: 'result', ip: clientIp(req) });
      return res.status(400).end();
    }
    try {
      const { catraca } = await resolveAtiva(deviceId, { route: 'result', req });
      if (!catraca) return emptyOk(res);

      const parsed = parseResultBody(req.body, { fallbackUuid: pickQuery(req, 'uuid').slice(0, 128) });
      // Formato do que chegou (só nomes de campos, sem valores) para confirmar o contrato real.
      const bodyObj = parseJsonBody(req.body);
      const formato = {
        content_type: pickHeader(req, 'content-type').slice(0, 64),
        body_tipo: typeof req.body,
        body_campos: Object.keys(bodyObj).slice(0, 20),
        query_campos: Object.keys(req.query || {}).filter((k) => k !== 'route').slice(0, 20),
      };

      let cmds = parsed.uuid ? await store.listCommandsByUuid(catraca.$id, parsed.uuid) : [];
      if (!cmds.length) {
        // Sem uuid reconhecível: com um comando por vez (batchMax = 1), o único `enviado` da catraca
        // é o que acabou de ser entregue. Com mais de um, não arriscamos fechar o errado.
        const sent = await store.listSentCommands(catraca.$id);
        if (sent.length === 1 && parsed.items.length === 1) {
          cmds = sent;
          logLine('warn', 'result_sem_uuid_fallback', { catraca_id: catraca.$id, comando_id: sent[0].$id, ...formato });
        } else {
          logLine('warn', parsed.uuid ? 'result_uuid_desconhecido' : 'result_sem_uuid', {
            catraca_id: catraca.$id,
            uuid: parsed.uuid || null,
            enviados: sent.length,
            ...formato,
          });
          return emptyOk(res);
        }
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
      logLine('error', 'result_falhou', { device_id: deviceId, erro: e?.message });
      return emptyOk(res);
    }
  }

  async function monitorHandler(req, res) {
    if (req.method !== 'POST') return notFound(res);
    if (!checkSecret(req, res, 'monitor')) return;
    const { monitorToken } = secrets();
    if (!monitorToken || !secretMatches(pickQuery(req, 'token'), monitorToken)) {
      logLine('warn', 'monitor_token_invalido', { ip: clientIp(req), configurado: Boolean(monitorToken) });
      return notFound(res);
    }
    const tipo = pickQuery(req, 'evento').toLowerCase();
    if (!MONITOR_EVENTO_RE.test(tipo)) {
      logLine('warn', 'monitor_evento_invalido', { evento: tipo.slice(0, 40) });
      return notFound(res);
    }
    if (!MONITOR_TIPOS.includes(tipo)) logLine('info', 'monitor_tipo_novo', { tipo });

    const body = parseJsonBody(req.body);
    // TODO: confirmar na doc se todos os eventos do Monitor trazem device_id no corpo.
    const deviceId = normalizeDeviceId(body.device_id ?? pickQuery(req, 'deviceId'));
    if (!deviceId) {
      logLine('warn', 'monitor_sem_device_id', { tipo, ip: clientIp(req) });
      return emptyOk(res);
    }
    try {
      const { catraca } = await resolveAtiva(deviceId, { route: `notif/${tipo}`, req });
      // Pendente, desconhecida ou fora do modo push: só log, nada gravado.
      if (!catraca) return emptyOk(res);

      // device_is_alive chega a cada alive_interval: só atualiza o último contato.
      if (tipo === 'device_is_alive') return emptyOk(res);

      const eventos = extractMonitorEvents(tipo, body, { deviceUtcOffsetMin: settings.deviceUtcOffsetMin });
      const acessos = [];
      for (const ev of eventos) {
        const acesso = acessoConcedidoDe(ev);
        if (acesso) acessos.push(acesso);
        await store.createEvento({
          academy_id: catraca.academy_id,
          catraca_id: catraca.$id,
          device_id: ev.device_id || deviceId,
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
      // Presença: depois da resposta (a catraca espera no máximo request_timeout = 5 s).
      if (acessos.length && onAcessoConcedido) {
        defer(
          (async () => {
            for (const acesso of acessos) {
              try {
                const r = await onAcessoConcedido({ academyId: catraca.academy_id, catraca, ...acesso });
                logLine('info', 'presenca_processada', {
                  catraca_id: catraca.$id,
                  academy_id: catraca.academy_id,
                  user_id: acesso.userId,
                  resultado: r?.skipped || (r?.leadId ? 'registrada' : 'aluno_nao_vinculado'),
                  student_id: r?.leadId || null,
                });
              } catch (e) {
                logLine('error', 'presenca_falhou', { catraca_id: catraca.$id, user_id: acesso.userId, erro: e?.message });
              }
            }
          })()
        );
      }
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
  const [{ databases, DB_ID }, { createAppwriteCatracaStore }, { waitUntil }] = await Promise.all([
    import('./academyAccess.js'),
    import('./catracaStore.js'),
    import('@vercel/functions'),
  ]);
  defaultHandlers = createCatracaHandlers({
    store: createAppwriteCatracaStore({ databases, dbId: DB_ID }),
    defer: (p) => waitUntil(p),
    onAcessoConcedido: async (acesso) => {
      const { registrarPresencaCatracaPush } = await import('./controlidHandlers.js');
      return registrarPresencaCatracaPush(acesso);
    },
  });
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
