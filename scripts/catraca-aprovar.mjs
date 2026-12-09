#!/usr/bin/env node
/**
 * Aprova uma catraca (associa o deviceId a uma academia e marca `ativa`), lista ou desativa.
 * A catraca aparece sozinha como `pendente` no primeiro GET /push com um deviceId desconhecido.
 *
 * Uso:
 *   node --env-file=.env scripts/catraca-aprovar.mjs --listar
 *   node --env-file=.env scripts/catraca-aprovar.mjs --device-id <int64> --academy <academyId> \
 *        --nome "Catraca recepção" [--local "Entrada principal"] [--modo-push]
 *   node --env-file=.env scripts/catraca-aprovar.mjs --device-id <int64> --desativar
 *
 * --modo-push também grava academies.settings.controlid.modo = "push" (e enabled = true) na academia.
 * Sem isso, a catraca fica ativa mas não recebe comandos enquanto a academia estiver no modo relay.
 */
import { Client, Databases, Query } from 'node-appwrite';
import { CATRACAS_COL, createAppwriteCatracaStore } from '../lib/server/catracaStore.js';
import { CATRACA_DEVICE_STATUS, normalizeDeviceId } from '../lib/catracaPush.js';
import { mergeControlIdIntoSettings, readControlIdConfig } from '../lib/controlidSettings.js';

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
const ACADEMIES_COL =
  process.env.VITE_APPWRITE_ACADEMIES_COLLECTION_ID || process.env.APPWRITE_ACADEMIES_COLLECTION_ID || 'academies';

if (!ENDPOINT || !PROJECT_ID || !API_KEY || !DB_ID) {
  console.error('Faltam variáveis Appwrite (endpoint, project, API key, DB).');
  process.exit(1);
}
const databases = new Databases(new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(API_KEY));
const store = createAppwriteCatracaStore({ databases, dbId: DB_ID });

if (args.listar) {
  const list = await databases.listDocuments(DB_ID, CATRACAS_COL, [Query.orderDesc('$updatedAt'), Query.limit(100)]);
  for (const c of list.documents) {
    console.log(
      [c.$id, c.device_id, c.status || '(vazio)', c.academy_id || '-', c.nome, c.local || '', c.ultimo_contato || '']
        .join(' | ')
    );
  }
  if (!list.documents.length) console.log('Nenhuma catraca.');
  process.exit(0);
}

const deviceId = normalizeDeviceId(args['device-id']);
if (!deviceId) {
  console.error('Informe --device-id <int64> (ou --listar).');
  process.exit(1);
}
const existing = await store.findCatracaByDeviceId(deviceId);

if (args.desativar) {
  if (!existing) {
    console.error('Catraca não encontrada.');
    process.exit(1);
  }
  await store.updateCatraca(existing.$id, { status: CATRACA_DEVICE_STATUS.PENDENTE });
  console.log(`✔ Catraca ${existing.$id} (device ${deviceId}) voltou para pendente: não recebe mais comandos.`);
  process.exit(0);
}

const academyId = String(args.academy || '').trim();
const nome = String(args.nome || '').trim();
if (!academyId || !nome) {
  console.error('Uso: --device-id <int64> --academy <academyId> --nome "<nome>" [--local "<local>"] [--modo-push]');
  process.exit(1);
}
const academy = await databases.getDocument(DB_ID, ACADEMIES_COL, academyId);

const data = {
  academy_id: academyId,
  nome: nome.slice(0, 128),
  local: String(args.local || '').slice(0, 128) || existing?.local || null,
  status: CATRACA_DEVICE_STATUS.ATIVA,
};
const doc = existing
  ? await store.updateCatraca(existing.$id, data)
  : await store.createCatraca({ device_id: deviceId, ...data });
console.log(`✔ Catraca ${doc.$id} (device ${deviceId}) ativa na academia ${academyId}.`);

const cfg = readControlIdConfig(academy.settings);
if (args['modo-push']) {
  const merged = mergeControlIdIntoSettings(academy.settings, { modo: 'push', enabled: true });
  await databases.updateDocument(DB_ID, ACADEMIES_COL, academyId, { settings: JSON.stringify(merged) });
  console.log('✔ Academia passou para o modo push (o relay deixa de atuar nela).');
} else if (cfg.modo !== 'push') {
  console.log(`⚠ A academia está no modo "${cfg.modo}": a catraca só recebe comandos depois de --modo-push.`);
}
