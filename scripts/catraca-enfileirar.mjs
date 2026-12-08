#!/usr/bin/env node
/**
 * Enfileira um comando para uma catraca (entregue no próximo GET /push).
 *
 * Uso:
 *   node --env-file=.env scripts/catraca-enfileirar.mjs --catraca <id> liberar-giro [clockwise|anticlockwise|both]
 *   node --env-file=.env scripts/catraca-enfileirar.mjs --catraca <id> cadastrar-usuario <userId> "<nome>"
 *   node --env-file=.env scripts/catraca-enfileirar.mjs --catraca <id> bloquear-usuario <userId>
 *   node --env-file=.env scripts/catraca-enfileirar.mjs --catraca <id> desbloquear-usuario <userId>
 *   node --env-file=.env scripts/catraca-enfileirar.mjs --catraca <id> cadastrar-cartao <userId> <numero>
 *   node --env-file=.env scripts/catraca-enfileirar.mjs --catraca <id> remover-usuario <userId>
 *   node --env-file=.env scripts/catraca-enfileirar.mjs --comando <comandoId>        # consulta status
 */
import { Client, Databases } from 'node-appwrite';
import { createAppwriteCatracaStore } from '../lib/server/catracaStore.js';
import { createCatracaCommandService } from '../lib/server/catracaCommands.js';

const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return '';
  const v = argv[i + 1] || '';
  argv.splice(i, 2);
  return v;
};
const catracaId = opt('catraca');
const comandoId = opt('comando');
const [acao, a1, a2] = argv;

const ENDPOINT = process.env.APPWRITE_ENDPOINT || process.env.VITE_APPWRITE_ENDPOINT || '';
const PROJECT_ID = process.env.APPWRITE_PROJECT_ID || process.env.APPWRITE_PROJECT || process.env.VITE_APPWRITE_PROJECT || '';
const API_KEY = process.env.APPWRITE_API_KEY || '';
const DB_ID = process.env.VITE_APPWRITE_DATABASE_ID || process.env.APPWRITE_DATABASE_ID || '';
if (!ENDPOINT || !PROJECT_ID || !API_KEY || !DB_ID) {
  console.error('Faltam variáveis Appwrite (endpoint, project, API key, DB).');
  process.exit(1);
}

const databases = new Databases(new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(API_KEY));
const store = createAppwriteCatracaStore({ databases, dbId: DB_ID });

if (comandoId) {
  const c = await store.getCommand(comandoId);
  if (!c) {
    console.error('Comando não encontrado');
    process.exit(1);
  }
  const { $id, endpoint, status, tentativas, enviado_em, concluido_em, resposta } = c;
  console.log(JSON.stringify({ $id, endpoint, status, tentativas, enviado_em, concluido_em, resposta }, null, 2));
  process.exit(0);
}

const catraca = catracaId ? await store.getCatraca(catracaId) : null;
if (!catraca) {
  console.error('Informe --catraca <id> válido.');
  process.exit(1);
}
const svc = createCatracaCommandService(store);
const origem = 'script';
let cmd;
switch (acao) {
  case 'liberar-giro': cmd = await svc.liberarGiro(catraca, a1 || 'clockwise', { origem }); break;
  case 'cadastrar-usuario': cmd = await svc.cadastrarUsuario(catraca, { userId: a1, name: a2 }, { origem }); break;
  case 'bloquear-usuario': cmd = await svc.bloquearUsuario(catraca, a1, { origem }); break;
  case 'desbloquear-usuario': cmd = await svc.desbloquearUsuario(catraca, a1, { origem }); break;
  case 'cadastrar-cartao': cmd = await svc.cadastrarCartao(catraca, { userId: a1, value: a2 }, { origem }); break;
  case 'remover-usuario': cmd = await svc.removerUsuario(catraca, a1, { origem }); break;
  default:
    console.error('Ação inválida. Veja o cabeçalho do script.');
    process.exit(1);
}
console.log(`✔ Comando ${cmd.$id} enfileirado (${cmd.endpoint}). Consulte com --comando ${cmd.$id}`);
