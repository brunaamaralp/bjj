#!/usr/bin/env node
/**
 * Configura UMA catraca Control iD (iDBlock) para falar com o Nave em modo Push + Monitor.
 * Rode uma única vez, num PC na MESMA rede local da catraca (Node 18+, sem dependências).
 *
 * O que faz:
 *  1. POST http://IP/login.fcgi                 → session
 *  2. POST http://IP/get_configuration.fcgi     → salva backup em arquivo ANTES de mudar
 *  3. Mostra o que vai mudar e pede confirmação
 *  4. POST http://IP/set_configuration.fcgi     → seções push_server e monitor
 *  5. Lê de novo e mostra o resultado; POST logout.fcgi
 *
 * Uso:
 *   node scripts/catraca-configurar.mjs --ip 192.168.0.50 --url https://www.navefit.com --token <TOKEN>
 *   (a senha é pedida no terminal; ou use --senha / variável CATRACA_SENHA)
 *
 * Opções:
 *   --ip <ip[:porta]>          IP da catraca na rede local (obrigatório)
 *   --url <https://...>        URL base do Nave na nuvem (obrigatório)
 *   --token <token>            token da catraca gerado por scripts/catraca-cadastrar.mjs (obrigatório)
 *   --login <usuario>          padrão: admin
 *   --senha <senha>            senha da interface web (evite: fica no histórico do shell)
 *   --periodo <segundos>       push_request_period (padrão 5)
 *   --timeout-ms <ms>          push_request_timeout e monitor.request_timeout (padrão 15000)
 *   --push-address <valor>     sobrescreve push_remote_address calculado
 *   --monitor-hostname <host>  sobrescreve monitor.hostname
 *   --monitor-port <porta>     sobrescreve monitor.port
 *   --monitor-path <caminho>   sobrescreve monitor.path
 *   --sem-monitor | --sem-push configura só uma das seções
 *   --sim                      não pergunta (aplica direto) — use só depois de revisar com uma execução normal
 *
 * Campos conferidos em "Configuration Parameters" da Access API:
 *   push_server: push_remote_address, push_request_period (s), push_request_timeout (ms)
 *   monitor:     hostname, port, path, request_timeout (ms)
 */
import fs from 'node:fs';
import readline from 'node:readline';

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next == null || next.startsWith('--')) out[key] = true;
    else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

function ask(question, { hidden = false } = {}) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) {
    rl._writeToOutput = (s) => {
      if (s.includes(question)) rl.output.write(s);
      else rl.output.write('');
    };
  }
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer);
    });
  });
}

function fail(msg) {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}

/** Monta os valores a gravar (strings, como nos exemplos da documentação). */
export function buildTargetConfig({ url, token, periodo = 5, timeoutMs = 15000, overrides = {}, push = true, monitor = true }) {
  const base = new URL(url);
  const isHttps = base.protocol === 'https:';
  const basePath = base.pathname.replace(/\/+$/, '');
  const out = {};
  if (push) {
    out.push_server = {
      // A catraca chama <push_remote_address>/push e <push_remote_address>/result.
      // TODO: confirmar na doc que /push e /result são anexados ao push_remote_address
      // (o exemplo do iDCloud usa "https://push.idsecure.com.br/api", o que indica que sim).
      push_remote_address: overrides.pushAddress || `${base.origin}${basePath}/api/catraca/${token}`,
      push_request_period: String(periodo),
      push_request_timeout: String(timeoutMs),
    };
  }
  if (monitor) {
    out.monitor = {
      // A catraca faz POST em <hostname>:<port>/<path>/<tipo>.
      // TODO: confirmar na doc se o Monitor usa HTTPS na porta 443 (a doc só mostra exemplos HTTP).
      hostname: overrides.monitorHostname || base.hostname,
      port: String(overrides.monitorPort || base.port || (isHttps ? 443 : 80)),
      path: overrides.monitorPath || `${basePath.replace(/^\//, '')}${basePath ? '/' : ''}api/catraca/${token}/notifications`,
      request_timeout: String(timeoutMs),
    };
  }
  return out;
}

async function device(base, endpoint, { session, body }) {
  const url = `${base}/${endpoint}${session ? `?session=${encodeURIComponent(session)}` : ''}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) throw new Error(`${endpoint} → HTTP ${res.status}: ${text.slice(0, 300)}`);
  return data;
}

function mask(value, token) {
  return token ? String(value).split(token).join(`${token.slice(0, 4)}…${token.slice(-4)}`) : String(value);
}

async function main() {
  const args = parseArgs(process.argv);
  const ip = String(args.ip || '').trim();
  const url = String(args.url || '').trim();
  const token = String(args.token || '').trim();
  if (!ip) fail('Informe --ip da catraca.');
  if (!/^https?:\/\//.test(url)) fail('Informe --url com http:// ou https://');
  if (token.length < 32) fail('Informe --token (mínimo 32 caracteres), gerado por scripts/catraca-cadastrar.mjs');

  const target = buildTargetConfig({
    url,
    token,
    periodo: Number(args.periodo) > 0 ? Math.trunc(Number(args.periodo)) : 5,
    timeoutMs: Number(args['timeout-ms']) > 0 ? Math.trunc(Number(args['timeout-ms'])) : 15000,
    overrides: {
      pushAddress: args['push-address'],
      monitorHostname: args['monitor-hostname'],
      monitorPort: args['monitor-port'],
      monitorPath: args['monitor-path'],
    },
    push: !args['sem-push'],
    monitor: !args['sem-monitor'],
  });

  const base = `http://${ip.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  const login = String(args.login || 'admin');
  const senha = String(args.senha || process.env.CATRACA_SENHA || '') || (await ask(`Senha de ${login}@${ip}: `, { hidden: true }));
  if (!senha) fail('Senha vazia.');

  console.log(`\n→ Login em ${base}/login.fcgi`);
  const { session } = await device(base, 'login.fcgi', { body: { login, password: senha } });
  if (!session) fail('A catraca não devolveu session (usuário/senha?).');

  try {
    const fields = Object.fromEntries(Object.entries(target).map(([sec, obj]) => [sec, Object.keys(obj)]));
    const current = await device(base, 'get_configuration.fcgi', { session, body: fields });

    // Backup completo das seções que vamos tocar, antes de qualquer alteração.
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupFile = `catraca-backup-${ip.replace(/[^0-9a-z.-]/gi, '_')}-${stamp}.json`;
    fs.writeFileSync(backupFile, JSON.stringify({ ip, lido_em: new Date().toISOString(), configuracao: current }, null, 2));
    console.log(`✔ Backup salvo em ${backupFile}`);

    console.log('\nAlterações propostas:');
    let changes = 0;
    for (const [sec, obj] of Object.entries(target)) {
      for (const [k, v] of Object.entries(obj)) {
        const before = current?.[sec]?.[k];
        const same = String(before ?? '') === String(v);
        if (!same) changes += 1;
        console.log(`  ${same ? ' ' : '*'} ${sec}.${k}: ${JSON.stringify(mask(before ?? '', token))} → ${JSON.stringify(mask(v, token))}`);
      }
    }
    if (!changes) {
      console.log('\nNada a mudar: a catraca já está configurada.');
      return;
    }

    if (!args.sim) {
      const ok = (await ask('\nAplicar essas alterações na catraca? Digite "sim" para confirmar: ')).trim().toLowerCase();
      if (ok !== 'sim') {
        console.log('Cancelado. Nada foi alterado.');
        return;
      }
    }

    await device(base, 'set_configuration.fcgi', { session, body: target });
    const after = await device(base, 'get_configuration.fcgi', { session, body: fields });
    console.log('\n✔ Configuração aplicada. Valores lidos de volta:');
    for (const [sec, obj] of Object.entries(after || {})) {
      for (const [k, v] of Object.entries(obj || {})) console.log(`  ${sec}.${k} = ${JSON.stringify(mask(v, token))}`);
    }
    console.log(`\nPara desfazer, reaplique os valores do arquivo ${backupFile} com set_configuration.`);
  } finally {
    try {
      await device(base, 'logout.fcgi', { session });
    } catch {
      /* ignora */
    }
  }
}

const isMain = import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('catraca-configurar.mjs');
if (isMain) {
  main().catch((e) => fail(e?.message || String(e)));
}
