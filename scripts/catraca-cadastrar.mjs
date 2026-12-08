#!/usr/bin/env node
/**
 * Cadastra uma catraca no Nave e gera o token secreto que vai na URL configurada nela.
 * O token é mostrado UMA vez; no banco fica só o SHA-256 (catracas.token_hash).
 *
 * Uso:
 *   node --env-file=.env scripts/catraca-cadastrar.mjs --academy <academyId> --device-id <int64> \
 *        --nome "Catraca recepção" [--local "Entrada principal"] [--url https://www.navefit.com]
 *
 * O deviceId aparece na interface web da catraca e também chega no GET /push (?deviceId=).
 */
import { randomBytes } from 'node:crypto';
import { Client, Databases } from 'node-appwrite';
import { createAppwriteCatracaStore } from '../lib/server/catracaStore.js';
import { hashCatracaToken, normalizeDeviceId } from '../lib/catracaPush.js';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
    return acc;
  }, [])
);

const ENDPOINT = process.env.APPWRITE_ENDPOINT || process.env.VITE_APPWRITE_ENDPOINT || '';
const PROJECT_ID = process.env.APPWRITE_PROJECT_ID || process.env.APPWRITE_PROJECT || process.env.VITE_APPWRITE_PROJECT || '';
const API_KEY = process.env.APPWRITE_API_KEY || '';
const DB_ID = process.env.VITE_APPWRITE_DATABASE_ID || process.env.APPWRITE_DATABASE_ID || '';

const academyId = String(args.academy || '').trim();
const deviceId = normalizeDeviceId(args['device-id']);
const nome = String(args.nome || '').trim();
const url = String(args.url || 'https://www.navefit.com').replace(/\/+$/, '');

if (!academyId || !deviceId || !nome) {
  console.error('Uso: --academy <id> --device-id <int64> --nome "<nome>" [--local "<local>"] [--url <base>]');
  process.exit(1);
}
if (!ENDPOINT || !PROJECT_ID || !API_KEY || !DB_ID) {
  console.error('Faltam variáveis Appwrite (endpoint, project, API key, DB).');
  process.exit(1);
}

const databases = new Databases(new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(API_KEY));
const store = createAppwriteCatracaStore({ databases, dbId: DB_ID });

await databases.getDocument(DB_ID, process.env.VITE_APPWRITE_ACADEMIES_COLLECTION_ID || process.env.APPWRITE_ACADEMIES_COLLECTION_ID || 'academies', academyId);

const token = randomBytes(32).toString('hex');
const doc = await store.createCatraca({
  academy_id: academyId,
  device_id: deviceId,
  nome: nome.slice(0, 128),
  local: String(args.local || '').slice(0, 128) || null,
  token_hash: hashCatracaToken(token),
  ativo: true,
});

console.log(`\n✔ Catraca cadastrada: ${doc.$id}`);
console.log('\nGuarde o token agora (ele não é exibido de novo):');
console.log(`  ${token}`);
console.log('\nURLs que a catraca vai usar:');
console.log(`  Push:    ${url}/api/catraca/${token}/push  e  /result`);
console.log(`  Monitor: ${url}/api/catraca/${token}/notifications/<tipo>`);
console.log('\nPróximo passo (num PC na rede da catraca):');
console.log(`  node scripts/catraca-configurar.mjs --ip <IP_DA_CATRACA> --url ${url} --token ${token}\n`);
