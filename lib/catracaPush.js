/**
 * Regras puras do canal Push + Monitor da catraca Control iD (iDBlock).
 *
 * Fluxo (a catraca é quem chama o Nave, conexão de saída, via Worker em catraca.navefit.com):
 *  - Push:    GET  http://{push_remote_address}/push?deviceId=<int64>&uuid=<string>
 *             POST http://{push_remote_address}/result?deviceId=<int64>  body { uuid, endpoint, response | error }
 *  - Monitor: POST http://{hostname}:{port}/{path}/<evento>  (dao, catra_event, device_is_alive, ...)
 *
 * Referências:
 *  - https://www.controlid.com.br/docs/access-api-en/push-mode/introduction-to-push/
 *  - https://www.controlid.com.br/docs/access-api-en/monitor/introduction-to-monitor/
 *  - https://www.controlid.com.br/docs/access-api-en/configurations/configuration-parameters/
 */
import { createHash, timingSafeEqual } from 'node:crypto';

export const CATRACA_STATUS = Object.freeze({
  PENDENTE: 'pendente',
  ENVIADO: 'enviado',
  CONCLUIDO: 'concluido',
  ERRO: 'erro',
});

/** Situação do cadastro da catraca no Nave. Só `ativa` recebe comandos e grava eventos. */
export const CATRACA_DEVICE_STATUS = Object.freeze({
  PENDENTE: 'pendente',
  ATIVA: 'ativa',
});

/** Cabeçalho que o Cloudflare Worker adiciona em toda requisição da catraca. */
export const CATRACA_SECRET_HEADER = 'x-catraca-secret';

/** Nome de evento do Monitor aceito no caminho (evita gravar lixo em `tipo`). */
export const MONITOR_EVENTO_RE = /^[a-z][a-z0-9_]{0,31}$/;

/** Limite de caracteres para JSON guardado em atributos string do Appwrite. */
export const CATRACA_JSON_MAX = 65535;

/**
 * Tipos de notificação do Monitor conhecidos (doc "Introduction to Monitor").
 * Outros nomes válidos (MONITOR_EVENTO_RE) também são gravados, com log `monitor_tipo_novo`.
 */
export const MONITOR_TIPOS = Object.freeze([
  'dao',
  'usb_drive',
  'template',
  'fingerprint',
  'user_image',
  'face_template',
  'card',
  'tag',
  'pin',
  'password',
  'catra_event',
  'operation_mode',
  'device_is_alive',
  'door',
  'secbox',
  'access_photo',
  'sip_call',
]);

/** Sentidos aceitos pela ação `catra` (doc "Remote door and turnstile opening"). */
export const SENTIDOS_GIRO = Object.freeze(['clockwise', 'anticlockwise', 'both']);

const ENV_NUM = (name, fallback, { min = 0 } = {}) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= min ? Math.trunc(n) : fallback;
};

/** Configuração do canal, lida do ambiente com padrões seguros. */
export function readCatracaPushSettings() {
  return {
    /** Segundos sem `/result` até o comando `enviado` voltar para a fila. */
    resultTimeoutSec: ENV_NUM('CATRACA_RESULT_TIMEOUT_SEC', 120, { min: 10 }),
    /** Tentativas máximas de envio antes de marcar `erro`. */
    maxTentativas: ENV_NUM('CATRACA_MAX_TENTATIVAS', 3, { min: 1 }),
    /**
     * Comandos por resposta do `/push`. 1 = formato simples (documentado e confirmado).
     * >1 = lote `transactions`. TODO: confirmar na doc em qual requisição chega
     * `transactions_results` antes de subir este valor em produção.
     */
    batchMax: Math.min(ENV_NUM('CATRACA_PUSH_BATCH_MAX', 1, { min: 1 }), 20),
    /** Intervalo mínimo entre gravações de `ultimo_contato` (evita 1 write a cada poll). 0 = sempre (só em teste). */
    contatoThrottleSec: ENV_NUM('CATRACA_CONTATO_THROTTLE_SEC', 30, { min: 0 }),
    /** Máximo de catracas `pendente` criadas automaticamente por deviceId desconhecido. */
    pendentesMax: ENV_NUM('CATRACA_PENDENTES_MAX', 20, { min: 0 }),
    /** Cache em memória do `modo` da academia (evita 1 leitura extra a cada poll). */
    academiaCacheSec: ENV_NUM('CATRACA_ACADEMIA_CACHE_SEC', 60, { min: 0 }),
    /**
     * Fuso do relógio da catraca, em minutos em relação ao UTC. A iDBlock manda `time` como Unix
     * timestamp da hora LOCAL (observado na catraca real: hora de Brasília marcada como UTC).
     * Padrão -180 (America/Sao_Paulo, sem horário de verão).
     */
    deviceUtcOffsetMin: (() => {
      const n = Number(process.env.CATRACA_DEVICE_UTC_OFFSET_MIN);
      return Number.isFinite(n) ? Math.trunc(n) : -180;
    })(),
  };
}

/**
 * Compara segredos em tempo constante. Segredo esperado vazio → sempre falso
 * (sem CATRACA_SECRET configurado, nenhuma chamada passa).
 */
export function secretMatches(received, expected) {
  const exp = String(expected || '');
  if (!exp) return false;
  const a = createHash('sha256').update(String(received || ''), 'utf8').digest();
  const b = createHash('sha256').update(exp, 'utf8').digest();
  return timingSafeEqual(a, b);
}

export function pickHeader(req, name) {
  const v = req?.headers?.[name] ?? req?.headers?.[name.toLowerCase()];
  return String(Array.isArray(v) ? v[0] : v ?? '').trim();
}

export function pickQuery(req, key) {
  const v = req?.query?.[key];
  return String(Array.isArray(v) ? v[0] : v ?? '').trim();
}

/**
 * deviceId é int64: guardamos e comparamos como string de dígitos para não perder
 * precisão acima de 2^53 em JavaScript.
 */
export function normalizeDeviceId(raw) {
  const s = String(raw ?? '').trim();
  if (!/^-?\d{1,20}$/.test(s)) return '';
  return s.replace(/^(-?)0+(?=\d)/, '$1');
}

/** Corpo da requisição em objeto (Vercel/Express entregam objeto; outros clientes, string/Buffer). */
export function parseJsonBody(body) {
  if (body == null || body === '') return {};
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof body === 'object' ? body : {};
}

export function safeJsonString(value, max = CATRACA_JSON_MAX) {
  let s;
  if (typeof value === 'string') s = value;
  else {
    try {
      s = JSON.stringify(value ?? null);
    } catch {
      s = String(value);
    }
  }
  return s.length > max ? s.slice(0, max) : s;
}

function parseStoredBody(raw) {
  if (raw == null || raw === '') return undefined;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** Converte um documento de comando no objeto que a catraca espera. */
export function commandToPushItem(cmd) {
  const item = {
    verb: String(cmd.verb || 'POST').toUpperCase(),
    endpoint: String(cmd.endpoint || ''),
  };
  const body = parseStoredBody(cmd.body);
  if (body !== undefined) item.body = body;
  item.contentType = String(cmd.content_type || 'application/json');
  if (cmd.query_string) item.queryString = String(cmd.query_string);
  return item;
}

/**
 * Monta a resposta do GET /push.
 * - 0 comandos → null (o handler responde corpo vazio: "An empty response means that there is no push").
 * - 1 comando e batchMax = 1 → objeto simples.
 * - Senão → { transactions: [{ transactionid, ...campos }] }.
 */
export function buildPushResponse(commands, { batchMax = 1 } = {}) {
  const list = Array.isArray(commands) ? commands : [];
  if (!list.length) return null;
  if (batchMax <= 1 || list.length === 1) {
    return commandToPushItem(list[0]);
  }
  return {
    transactions: list.map((cmd, i) => ({
      transactionid: i + 1,
      ...commandToPushItem(cmd),
    })),
  };
}

/**
 * Decide o novo estado de um comando `enviado` cujo `/result` não chegou a tempo.
 * @returns {null | { status: string, resposta?: string }}
 */
export function decideStaleCommand(cmd, { nowMs, resultTimeoutSec, maxTentativas }) {
  if (cmd?.status !== CATRACA_STATUS.ENVIADO) return null;
  const sentMs = Date.parse(cmd.enviado_em || '');
  if (!Number.isFinite(sentMs)) return { status: CATRACA_STATUS.PENDENTE };
  if (nowMs - sentMs < resultTimeoutSec * 1000) return null;
  const tentativas = Number(cmd.tentativas) || 0;
  if (tentativas >= maxTentativas) {
    return {
      status: CATRACA_STATUS.ERRO,
      resposta: safeJsonString({ erro: 'timeout', detalhe: `Sem /result após ${tentativas} tentativa(s)` }),
    };
  }
  return { status: CATRACA_STATUS.PENDENTE };
}

/**
 * Interpreta o corpo do POST /result.
 * Formato simples: { uuid, endpoint, response } ou { uuid, endpoint, error }.
 * Lote: { uuid?, transactions_results: [{ transactionid, success, response }] }.
 * @returns {{ uuid: string, items: Array<{ transactionId: number|null, endpoint: string, ok: boolean, resposta: string }> }}
 */
export function parseResultBody(body, { fallbackUuid = '' } = {}) {
  const b = parseJsonBody(body);
  // TODO: confirmar na doc onde vem o uuid no POST /result. Na catraca real o corpo chegou sem
  // `uuid`; aceitamos também o da query string (?uuid=).
  const uuid = String(b.uuid ?? fallbackUuid ?? '').trim();
  if (Array.isArray(b.transactions_results)) {
    // TODO: confirmar na doc se transactions_results chega no POST /result (a doc só diz
    // "A resposta aos comandos em lotes contém o objeto transactions_results").
    return {
      uuid,
      items: b.transactions_results.map((t) => {
        const ok = t?.success === true || t?.success === 'true';
        return {
          transactionId: Number.isFinite(Number(t?.transactionid)) ? Number(t.transactionid) : null,
          endpoint: '',
          ok,
          resposta: safeJsonString(t?.response ?? ''),
        };
      }),
    };
  }
  const hasError = Object.prototype.hasOwnProperty.call(b, 'error') && b.error != null && b.error !== '';
  return {
    uuid,
    items: [
      {
        transactionId: null,
        endpoint: String(b.endpoint ?? ''),
        ok: !hasError,
        resposta: safeJsonString(hasError ? { error: b.error } : b.response ?? ''),
      },
    ],
  };
}

/**
 * Converte o `time` da catraca (segundos, hora local marcada como UTC) para ISO em UTC.
 * @param {number} offsetMin fuso da catraca em minutos (ex.: -180 para Brasília)
 */
export function deviceTimeToIso(raw, offsetMin = 0) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date((n - offsetMin * 60) * 1000).toISOString();
}

function toIntOrNull(raw) {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

/**
 * Extrai os campos principais de uma notificação do Monitor.
 * Para `dao`, gera um evento por item de `object_changes` (cada access_log vira um registro).
 * @returns {Array<{ tipo: string, evento: string, user_id: number|null, ocorrido_em: string|null, device_id: string, payload: unknown }>}
 */
export function extractMonitorEvents(tipo, body, { deviceUtcOffsetMin = 0 } = {}) {
  const b = parseJsonBody(body);
  const deviceId = normalizeDeviceId(b.device_id);

  if (tipo === 'dao' && Array.isArray(b.object_changes) && b.object_changes.length) {
    return b.object_changes.map((ch) => {
      const v = ch?.values && typeof ch.values === 'object' ? ch.values : {};
      const object = String(ch?.object || '');
      const changeType = String(ch?.type || '');
      // access_logs.event é um código numérico (doc "List of Objects"); guardamos o código cru.
      const evento =
        object === 'access_logs' && v.event != null
          ? `access_logs:${v.event}`
          : `${object}:${changeType}`.replace(/:$/, '');
      return {
        tipo,
        evento,
        user_id: toIntOrNull(v.user_id),
        ocorrido_em: deviceTimeToIso(v.time, deviceUtcOffsetMin),
        device_id: normalizeDeviceId(v.device_id) || deviceId,
        payload: { device_id: b.device_id, object_change: ch },
      };
    });
  }

  let evento = tipo;
  if (tipo === 'catra_event' && b.event && typeof b.event === 'object') {
    evento = String(b.event.name || b.event.type || tipo);
  } else if (tipo === 'door' && b.door && typeof b.door === 'object') {
    evento = b.door.open === true || b.door.open === 'true' ? 'door:open' : 'door:closed';
  } else if (tipo === 'operation_mode' && b.operation_mode && typeof b.operation_mode === 'object') {
    evento = String(b.operation_mode.mode_name || b.operation_mode.mode || tipo);
  }

  const time = b.time ?? b.event?.time ?? b.operation_mode?.time;
  return [
    {
      tipo,
      evento,
      user_id: toIntOrNull(b.user_id ?? b.event?.user_id),
      ocorrido_em: deviceTimeToIso(time, deviceUtcOffsetMin),
      device_id: deviceId,
      payload: b,
    },
  ];
}

/**
 * Código de `access_logs.event` para "acesso concedido".
 * TODO: confirmar na doc (List of Objects → access_logs). Observado na iDBlock real: 7 quando o rosto é
 * reconhecido, 10 na liberação remota (execute_actions catra) e 13 quando a pessoa desiste do giro.
 */
export const ACCESS_LOG_EVENTO_CONCEDIDO = '7';

/**
 * Se o evento extraído por extractMonitorEvents for um acesso concedido a um usuário identificado,
 * devolve os dados para registrar presença; senão, null.
 * @returns {{ userId: number, logId: string, ocorridoEm: string, portalId: string } | null}
 */
export function acessoConcedidoDe(ev) {
  if (!ev || ev.tipo !== 'dao') return null;
  const ch = ev.payload?.object_change;
  if (!ch || ch.object !== 'access_logs' || (ch.type && ch.type !== 'inserted')) return null;
  const v = ch.values && typeof ch.values === 'object' ? ch.values : {};
  if (String(v.event ?? '') !== ACCESS_LOG_EVENTO_CONCEDIDO) return null;
  const userId = Number(ev.user_id);
  if (!Number.isSafeInteger(userId) || userId <= 0) return null;
  if (!ev.ocorrido_em) return null;
  const deviceId = normalizeDeviceId(ev.device_id) || '';
  const id = String(v.id ?? '').trim();
  return {
    userId,
    // Prefixo evita colisão com os ids de log do relay (mesma academia, numeração da catraca).
    logId: id ? `push:${deviceId}:${id}`.slice(0, 100) : '',
    ocorridoEm: ev.ocorrido_em,
    portalId: String(v.portal_id ?? '').slice(0, 50),
  };
}
