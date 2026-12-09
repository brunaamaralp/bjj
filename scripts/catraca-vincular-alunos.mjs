#!/usr/bin/env node
/**
 * Vincula os usuários já cadastrados na catraca aos alunos do Nave (students.controlid_user_id),
 * para a presença automática e o bloqueio funcionarem no modo push.
 *
 * 1. Pede a lista de usuários à catraca pela fila (load_objects), em páginas de 100.
 * 2. Cruza pelo nome (sem acento/caixa) com os alunos da academia.
 * 3. Mostra o relatório. Só grava com --aplicar, e só os vínculos com um único aluno candidato
 *    (nome exato ou abreviado). Os casados só pelo primeiro nome exigem --confirmar-primeiro-nome.
 *    --usuarios reaproveita a lista salva num relatório anterior, sem perguntar de novo à catraca.
 *
 * Uso:
 *   node --env-file=.env scripts/catraca-vincular-alunos.mjs --catraca <id> [--aplicar] [--confirmar-primeiro-nome]
 *        [--relatorio saida.json] [--usuarios usuarios.json]
 *   node --env-file=.env scripts/catraca-vincular-alunos.mjs --catraca <id> --manual <studentId>=<userId> [--manual ...]
 *     (se o aluno já tiver um usuário, o 2º vai em device_id: cadastro duplicado da mesma pessoa)
 *
 * Precisa da catraca ativa e falando com o Nave (cada página leva ~1 ciclo do push).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { Client, Databases, Query } from 'node-appwrite';
import { createAppwriteCatracaStore } from '../lib/server/catracaStore.js';
import { createCatracaCommandService } from '../lib/server/catracaCommands.js';
import { usuariosDaResposta, vincularPorNome } from '../lib/catracaVinculo.js';

const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? '' : argv[i + 1] || '';
};
const flag = (name) => argv.includes(`--${name}`);
const manuais = [];
argv.forEach((a, i) => {
  if (argv[i - 1] === '--manual') manuais.push(a);
});

const catracaId = opt('catraca');
const aplicar = flag('aplicar');
const relatorioPath = opt('relatorio');
const usuariosPath = opt('usuarios');
const confirmarPrimeiroNome = flag('confirmar-primeiro-nome');
const PAGINA = 100;

const ENDPOINT = process.env.APPWRITE_ENDPOINT || process.env.VITE_APPWRITE_ENDPOINT || '';
const PROJECT_ID = process.env.APPWRITE_PROJECT_ID || process.env.APPWRITE_PROJECT || process.env.VITE_APPWRITE_PROJECT || '';
const API_KEY = process.env.APPWRITE_API_KEY || '';
const DB_ID = process.env.VITE_APPWRITE_DATABASE_ID || process.env.APPWRITE_DATABASE_ID || '';
const STUDENTS_COL = process.env.VITE_APPWRITE_STUDENTS_COLLECTION_ID || process.env.APPWRITE_STUDENTS_COLLECTION_ID || '';
if (!ENDPOINT || !PROJECT_ID || !API_KEY || !DB_ID || !STUDENTS_COL) {
  console.error('Faltam variáveis Appwrite (endpoint, project, API key, DB, coleção de alunos).');
  process.exit(1);
}

const databases = new Databases(new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(API_KEY));
const store = createAppwriteCatracaStore({ databases, dbId: DB_ID });
const svc = createCatracaCommandService(store);

const catraca = catracaId ? await store.getCatraca(catracaId) : null;
if (!catraca || catraca.status !== 'ativa' || !catraca.academy_id) {
  console.error('Informe --catraca <id> de uma catraca ativa (veja scripts/catraca-aprovar.mjs --listar).');
  process.exit(1);
}
const academyId = catraca.academy_id;

async function vincular(studentId, patch) {
  await databases.updateDocument(DB_ID, STUDENTS_COL, studentId, patch);
}

if (manuais.length) {
  for (const par of manuais) {
    const [studentId, uid] = par.split('=');
    const userId = Number(uid);
    if (!studentId || !Number.isSafeInteger(userId) || userId <= 0) {
      console.error(`Par inválido: ${par} (use <studentId>=<userId>)`);
      process.exit(1);
    }
    const aluno = await databases.getDocument(DB_ID, STUDENTS_COL, studentId);
    if (aluno.academyId !== academyId) {
      console.error(`Aluno ${studentId} não é da academia da catraca.`);
      process.exit(1);
    }
    // 1º usuário em controlid_user_id; um 2º cadastro da mesma pessoa vai em device_id.
    const temId = (v) => Number.isSafeInteger(Number(v)) && Number(v) > 0;
    if ([aluno.controlid_user_id, aluno.device_id].map(Number).includes(userId)) {
      console.log(`= ${aluno.name} já está ligado ao usuário ${userId}`);
      continue;
    }
    const campo = !temId(aluno.controlid_user_id) ? 'controlid_user_id' : !temId(aluno.device_id) ? 'device_id' : '';
    if (!campo) {
      console.error(`${aluno.name} já tem 2 usuários da catraca; nada alterado.`);
      continue;
    }
    await vincular(studentId, { [campo]: userId });
    console.log(`✔ ${aluno.name} → usuário ${userId} da catraca (${campo})`);
  }
  process.exit(0);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function esperarComando(id, timeoutMs = 120_000) {
  const fim = Date.now() + timeoutMs;
  while (Date.now() < fim) {
    const c = await store.getCommand(id);
    if (c?.status === 'concluido') return c;
    if (c?.status === 'erro') throw new Error(`Comando ${id} falhou: ${String(c.resposta || '').slice(0, 300)}`);
    await sleep(3000);
  }
  throw new Error(`Comando ${id} sem resposta em ${timeoutMs / 1000}s (a catraca está chamando o /push?)`);
}

const usuarios = usuariosPath ? JSON.parse(readFileSync(usuariosPath, 'utf8')).usuariosCatraca || [] : [];
for (let offset = 0; !usuariosPath && offset < 10_000; offset += PAGINA) {
  const cmd = await svc.listarUsuarios(catraca, { limit: PAGINA, offset }, { origem: 'vincular' });
  process.stdout.write(`… pedindo usuários a partir de ${offset} (comando ${cmd.$id}) `);
  const feito = await esperarComando(cmd.$id);
  const pagina = usuariosDaResposta(feito.resposta);
  console.log(`→ ${pagina.length}`);
  if (!pagina.length && offset === 0) console.error('Resposta sem usuários:', String(feito.resposta || '').slice(0, 500));
  // Se a catraca ignorar offset, a página repete a anterior: para aqui.
  if (offset > 0 && pagina[0] && usuarios.some((u) => u.id === pagina[0].id)) {
    console.warn('⚠ A catraca ignorou offset: só a primeira página foi lida.');
    break;
  }
  usuarios.push(...pagina);
  if (pagina.length < PAGINA) break;
}

const alunos = [];
let cursor = null;
for (;;) {
  const q = [Query.equal('academyId', [academyId]), Query.limit(100)];
  if (cursor) q.push(Query.cursorAfter(cursor));
  const page = await databases.listDocuments(DB_ID, STUDENTS_COL, q);
  alunos.push(...page.documents.map((d) => ({ $id: d.$id, name: d.name, controlid_user_id: d.controlid_user_id, device_id: d.device_id })));
  if (page.documents.length < 100) break;
  cursor = page.documents[page.documents.length - 1].$id;
}

const r = vincularPorNome(usuarios, alunos);
const nomes = (us) => us.map((u) => `${u.id} "${u.name}"`).join(' + ');
console.log(`\nCatraca: ${usuarios.length} usuários · Nave: ${alunos.length} alunos`);
console.log(`  vincular (exato/abreviado):  ${r.vincular.length}`);
console.log(`  só pelo primeiro nome:       ${r.confirmar.length}`);
console.log(`  já vinculados:               ${r.jaVinculados.length}`);
console.log(`  mais de um aluno possível:   ${r.ambiguos.length}`);
console.log(`  conflito:                    ${r.conflitos.length}`);
console.log(`  na catraca, sem aluno:       ${r.semAluno.length}`);
console.log(`  aluno sem usuário:           ${r.alunosSemUsuario.length}`);
const lista = (t, xs, f) => xs.length && console.log(`\n${t}\n` + xs.map((x) => `  - ${f(x)}`).join('\n'));
lista('Vincular:', r.vincular, (x) => `${nomes(x.usuarios)} → ${x.aluno.name} [${x.nivel}]`);
lista('Só pelo primeiro nome (--confirmar-primeiro-nome):', r.confirmar, (x) => `${nomes(x.usuarios)} → ${x.aluno.name}`);
lista('Mais de um aluno possível (use --manual):', r.ambiguos, (x) => `${x.usuario.id} "${x.usuario.name}" ↔ ${x.alunos.map((a) => a.name).join(' | ')}`);
lista('Conflito:', r.conflitos, (x) => `${nomes(x.usuarios)} → ${x.aluno.name} (${x.motivo})`);
lista('Na catraca, sem aluno parecido:', r.semAluno, (u) => `${u.id} "${u.name}"`);
if (relatorioPath) {
  writeFileSync(relatorioPath, JSON.stringify({ usuariosCatraca: usuarios, ...r }, null, 2));
  console.log(`\nRelatório completo: ${relatorioPath}`);
}

if (!aplicar) {
  console.log('\nNada gravado. Rode de novo com --aplicar para gravar.');
  process.exit(0);
}
const aGravar = [...r.vincular, ...(confirmarPrimeiroNome ? r.confirmar : [])];
for (const v of aGravar) await vincular(v.aluno.$id, v.patch);
console.log(`\n✔ ${aGravar.length} aluno(s) vinculado(s).`);
