/**
 * Provisiona as coleções do canal Push + Monitor da catraca Control iD:
 *   catracas, catraca_comandos, catraca_eventos
 *
 * Coleções sem permissão para usuários: só o servidor (API key) lê e grava.
 * Idempotente: atributos e índices existentes são mantidos.
 *
 * Uso:
 *   node --env-file=.env scripts/provision-catraca-schema.mjs --dry-run       # só mostra o plano
 *   node --env-file=.env scripts/provision-catraca-schema.mjs                 # aplica (aditivo)
 *   node --env-file=.env scripts/provision-catraca-schema.mjs --drop-legacy   # + apaga token_hash/ativo
 *
 * Migração da versão com token na URL (aditiva, só se a coleção já existir):
 *  - catracas: cria `status` e índice único em `device_id`; torna `academy_id` e `token_hash` opcionais
 *    (catraca pendente não tem academia nem token).
 *  - catraca_comandos: cria `user_id` e o índice de dedupe.
 *  - --drop-legacy: apaga índices idx_token_hash/idx_academy_device e atributos token_hash/ativo.
 *    Catracas antigas ficam com status vazio (= não ativa): aprove com scripts/catraca-aprovar.mjs.
 *
 * IDs (opcionais, padrão = nome da coleção):
 *   APPWRITE_CATRACAS_COLLECTION_ID, APPWRITE_CATRACA_COMANDOS_COLLECTION_ID,
 *   APPWRITE_CATRACA_EVENTOS_COLLECTION_ID
 */
import fs from 'fs';
import path from 'path';
import { Client, Databases } from 'node-appwrite';

function applyEnvFile(relPath, { override } = { override: false }) {
  try {
    const p = path.resolve(process.cwd(), relPath);
    if (!fs.existsSync(p)) return;
    fs.readFileSync(p, 'utf-8')
      .split(/\r?\n/)
      .forEach((line) => {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (!m) return;
        let v = m[2];
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
        if (override || !(m[1] in process.env)) process.env[m[1]] = v;
      });
  } catch {
    void 0;
  }
}

applyEnvFile('.env');
applyEnvFile('.env.local', { override: true });

const DRY_RUN = process.argv.includes('--dry-run');
const DROP_LEGACY = process.argv.includes('--drop-legacy');
const ENDPOINT = process.env.APPWRITE_ENDPOINT || process.env.VITE_APPWRITE_ENDPOINT || '';
const PROJECT_ID =
  process.env.APPWRITE_PROJECT_ID || process.env.APPWRITE_PROJECT || process.env.VITE_APPWRITE_PROJECT || '';
const API_KEY = process.env.APPWRITE_API_KEY || '';
const DB_ID = process.env.VITE_APPWRITE_DATABASE_ID || process.env.APPWRITE_DATABASE_ID || '';

const COLS = {
  catracas: process.env.APPWRITE_CATRACAS_COLLECTION_ID || 'catracas',
  comandos: process.env.APPWRITE_CATRACA_COMANDOS_COLLECTION_ID || 'catraca_comandos',
  eventos: process.env.APPWRITE_CATRACA_EVENTOS_COLLECTION_ID || 'catraca_eventos',
};

/** Esquema: [tipo, key, opções]. */
const SCHEMA = {
  [COLS.catracas]: {
    name: 'catracas',
    attrs: [
      ['string', 'device_id', { size: 24, required: true }], // int64 como string (precisão)
      ['string', 'academy_id', { size: 64 }], // vazio enquanto pendente
      ['string', 'nome', { size: 128, required: true }],
      ['string', 'local', { size: 128 }],
      ['string', 'status', { size: 16, default: 'pendente' }], // pendente | ativa
      ['datetime', 'ultimo_contato', {}],
    ],
    indexes: [
      ['idx_device', 'unique', ['device_id']],
      ['idx_academy', 'key', ['academy_id']],
      ['idx_status', 'key', ['status']],
      ['idx_academy_status', 'key', ['academy_id', 'status']],
    ],
    // Atributos da versão anterior que passam a ser opcionais (migração aditiva).
    makeOptional: ['academy_id', 'token_hash'],
    legacyIndexes: ['idx_token_hash', 'idx_academy_device'],
    legacyAttrs: ['token_hash', 'ativo'],
  },
  [COLS.comandos]: {
    name: 'catraca_comandos',
    attrs: [
      ['string', 'academy_id', { size: 64, required: true }],
      ['string', 'catraca_id', { size: 64, required: true }],
      ['integer', 'user_id', {}], // usuário da catraca afetado (dedupe de bloqueio/desbloqueio)
      ['string', 'uuid', { size: 128 }], // uuid da transação push informado pela catraca
      ['integer', 'transaction_id', {}], // posição no lote (transactions), quando houver
      ['string', 'verb', { size: 8, required: true }],
      ['string', 'endpoint', { size: 128, required: true }],
      ['string', 'body', { size: 65535 }],
      ['string', 'content_type', { size: 64 }],
      ['string', 'query_string', { size: 512 }],
      ['string', 'status', { size: 16, required: true }], // pendente | enviado | concluido | erro
      ['string', 'resposta', { size: 65535 }],
      ['integer', 'tentativas', { default: 0 }],
      ['datetime', 'enviado_em', {}],
      ['datetime', 'concluido_em', {}],
      ['string', 'origem', { size: 64 }],
    ],
    indexes: [
      ['idx_catraca_status', 'key', ['catraca_id', 'status']],
      ['idx_catraca_uuid', 'key', ['catraca_id', 'uuid']],
      ['idx_catraca_status_user', 'key', ['catraca_id', 'status', 'user_id']],
      ['idx_academy', 'key', ['academy_id']],
    ],
  },
  [COLS.eventos]: {
    name: 'catraca_eventos',
    attrs: [
      ['string', 'academy_id', { size: 64, required: true }],
      ['string', 'catraca_id', { size: 64, required: true }],
      ['string', 'device_id', { size: 24 }],
      ['string', 'tipo', { size: 32, required: true }], // dao, catra_event, door, ...
      ['string', 'evento', { size: 128 }],
      ['integer', 'user_id', {}],
      ['datetime', 'ocorrido_em', {}],
      ['string', 'payload', { size: 65535 }],
    ],
    indexes: [
      ['idx_catraca_ocorrido', 'key', ['catraca_id', 'ocorrido_em']],
      ['idx_academy_ocorrido', 'key', ['academy_id', 'ocorrido_em']],
      ['idx_academy_user', 'key', ['academy_id', 'user_id']],
    ],
  },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exists = (e) => e?.code === 409 || String(e?.message || e).toLowerCase().includes('already exists');

async function createAttr(db, colId, [type, key, o]) {
  const req = Boolean(o.required);
  if (type === 'string') return db.createStringAttribute(DB_ID, colId, key, o.size, req, req ? undefined : o.default);
  if (type === 'integer') return db.createIntegerAttribute(DB_ID, colId, key, req, undefined, undefined, req ? undefined : o.default);
  if (type === 'boolean') return db.createBooleanAttribute(DB_ID, colId, key, req, req ? undefined : o.default);
  if (type === 'datetime') return db.createDatetimeAttribute(DB_ID, colId, key, req);
  throw new Error(`tipo desconhecido ${type}`);
}

async function waitAttrs(db, colId, keys) {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const res = await db.listAttributes(DB_ID, colId);
    const pending = keys.filter((k) => {
      const a = (res.attributes || []).find((x) => x.key === k);
      return !a || String(a.status) !== 'available';
    });
    if (!pending.length) return;
    await sleep(1500);
  }
  throw new Error(`Atributos não ficaram disponíveis em ${colId}`);
}

async function main() {
  console.log(DRY_RUN ? '== DRY RUN (nada será criado) ==' : '== Aplicando esquema ==');
  for (const [colId, spec] of Object.entries(SCHEMA)) {
    console.log(`\nColeção ${spec.name} (id ${colId})`);
    for (const [type, key, o] of spec.attrs) console.log(`  attr ${key}: ${type}${o.size ? `(${o.size})` : ''}${o.required ? ' obrigatório' : ''}`);
    for (const [key, type, attrs] of spec.indexes) console.log(`  index ${key}: ${type} [${attrs.join(', ')}]`);
    for (const key of spec.makeOptional || []) console.log(`  migração: ${key} passa a opcional (se existir)`);
    if (DROP_LEGACY) {
      for (const key of spec.legacyIndexes || []) console.log(`  --drop-legacy: apaga index ${key}`);
      for (const key of spec.legacyAttrs || []) console.log(`  --drop-legacy: apaga attr ${key}`);
    }
  }
  if (DRY_RUN) return;

  if (!ENDPOINT || !PROJECT_ID || !API_KEY || !DB_ID) {
    console.error('Faltam variáveis Appwrite (endpoint, project, API key, DB).');
    process.exit(1);
  }
  const db = new Databases(new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(API_KEY));

  for (const [colId, spec] of Object.entries(SCHEMA)) {
    try {
      // Sem permissões de usuário e sem document security: acesso apenas pela API key do servidor.
      await db.createCollection(DB_ID, colId, spec.name, [], false, true);
      console.log(`+ coleção ${colId}`);
    } catch (e) {
      if (!exists(e)) throw e;
      console.log(`= coleção ${colId} (existe)`);
    }
    for (const attr of spec.attrs) {
      try {
        await createAttr(db, colId, attr);
        console.log(`  + ${attr[1]}`);
        await sleep(800);
      } catch (e) {
        if (!exists(e)) throw e;
        console.log(`  = ${attr[1]} (existe)`);
      }
    }
    await waitAttrs(db, colId, spec.attrs.map((a) => a[1]));

    // Migração aditiva: atributos obrigatórios da versão anterior viram opcionais.
    if (spec.makeOptional?.length) {
      const { attributes = [] } = await db.listAttributes(DB_ID, colId);
      for (const key of spec.makeOptional) {
        const a = attributes.find((x) => x.key === key);
        if (!a || !a.required) continue;
        await db.updateStringAttribute(DB_ID, colId, key, false, null);
        console.log(`  ~ ${key} agora opcional`);
      }
    }
    if (DROP_LEGACY) {
      for (const key of spec.legacyIndexes || []) {
        try {
          await db.deleteIndex(DB_ID, colId, key);
          console.log(`  - index ${key}`);
        } catch (e) {
          if (e?.code !== 404) throw e;
        }
      }
      for (const key of spec.legacyAttrs || []) {
        try {
          await db.deleteAttribute(DB_ID, colId, key);
          console.log(`  - attr ${key}`);
          await sleep(800);
        } catch (e) {
          if (e?.code !== 404) throw e;
        }
      }
    }

    for (const [key, type, attrs] of spec.indexes) {
      try {
        await db.createIndex(DB_ID, colId, key, type, attrs);
        console.log(`  + index ${key}`);
      } catch (e) {
        if (!exists(e)) throw e;
        console.log(`  = index ${key} (existe)`);
      }
    }
  }
  console.log('\n✅ Coleções da catraca provisionadas.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
