/**
 * Exporta todos os alunos (students) para CSV, com todos os campos do documento
 * + dados do plano (catálogo da academia) + última mensalidade.
 *
 * Uso:
 *   node --env-file=.env scripts/export-students.mjs [--academy-id=xxx] [--out=alunos.csv] [--no-payments]
 *
 * Saída: CSV UTF-8 com BOM, separador ";" (abre direto no Excel pt-BR / Google Sheets).
 * Somente leitura: não grava nada no Appwrite.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;

const ENDPOINT = (env.APPWRITE_ENDPOINT || env.VITE_APPWRITE_ENDPOINT || 'https://sfo.cloud.appwrite.io/v1').replace(/\/$/, '');
const PROJECT = env.APPWRITE_PROJECT_ID || env.APPWRITE_PROJECT || env.VITE_APPWRITE_PROJECT_ID || env.VITE_APPWRITE_PROJECT || '';
const API_KEY = env.APPWRITE_API_KEY || '';
const DB_ID = env.VITE_APPWRITE_DATABASE_ID || env.APPWRITE_DATABASE_ID || '';
const STUDENTS_COL = env.VITE_APPWRITE_STUDENTS_COLLECTION_ID || env.APPWRITE_STUDENTS_COLLECTION_ID || '';
const ACADEMIES_COL = env.VITE_APPWRITE_ACADEMIES_COLLECTION_ID || env.APPWRITE_ACADEMIES_COLLECTION_ID || '';
const PAYMENTS_COL = env.VITE_APPWRITE_STUDENT_PAYMENTS_COL_ID || env.APPWRITE_STUDENT_PAYMENTS_COLLECTION_ID || '';

const args = process.argv.slice(2);
const arg = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=').trim() || '';
const academyFilter = arg('academy-id');
const outFile = arg('out') || `alunos-${new Date().toISOString().slice(0, 10)}.csv`;
const withPayments = !args.includes('--no-payments') && !!PAYMENTS_COL;

for (const [k, v] of Object.entries({ PROJECT, DB_ID, STUDENTS_COL, ACADEMIES_COL })) {
  if (!v) {
    console.error(`❌ Falta ${k} no .env`);
    process.exit(1);
  }
}

const { parseFinanceConfigRaw } = await import(pathToFileURL(path.resolve(__dirname, '../src/lib/financeConfigStorage.js')).href);
const { resolveStudentPlan, resolveStudentPlanBasePrice, resolveStudentPlanFinalPrice } = await import(
  pathToFileURL(path.resolve(__dirname, '../src/lib/planBilling.js')).href
);

async function listAll(collectionId, queries = []) {
  const out = [];
  let cursor = null;
  for (let page = 0; page < 1000; page += 1) {
    const q = [JSON.stringify({ method: 'limit', values: [100] }), JSON.stringify({ method: 'orderAsc', attribute: '$id' }), ...queries];
    if (cursor) q.push(JSON.stringify({ method: 'cursorAfter', values: [cursor] }));
    const qs = q.map((x) => `queries[]=${encodeURIComponent(x)}`).join('&');
    const headers = { 'X-Appwrite-Project': PROJECT };
    if (API_KEY) headers['X-Appwrite-Key'] = API_KEY;
    const res = await fetch(`${ENDPOINT}/databases/${DB_ID}/collections/${collectionId}/documents?${qs}`, { headers });
    if (!res.ok) throw new Error(`${collectionId}: HTTP ${res.status} ${await res.text()}`);
    const docs = (await res.json()).documents || [];
    out.push(...docs);
    if (docs.length < 100) break;
    cursor = docs[docs.length - 1].$id;
  }
  return out;
}

/** Normaliza nome de plano: minúsculas, sem acento, sem a palavra "plano" e sem pontuação. */
const normPlan = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\bplano\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * Casa o plano gravado no aluno com o catálogo.
 * 1) igual ao app; 2) nome normalizado; 3) sem adulto/infantil no nome → completa pelo tipo do aluno.
 */
function matchPlan(student, financeConfig, pay) {
  const exact = resolveStudentPlan(student, financeConfig, pay);
  if (exact) return { plan: exact, how: 'exato' };
  const raw = String(student?.plan || pay?.plan_name || '').trim();
  if (!raw) return { plan: null, how: '' };
  const plans = Array.isArray(financeConfig?.plans) ? financeConfig.plans : [];
  const key = normPlan(raw);
  const byNorm = plans.find((p) => normPlan(p.name) === key);
  if (byNorm) return { plan: byNorm, how: 'nome aproximado' };
  if (!/\b(adulto|infantil|crianca|kids)\b/.test(key)) {
    const t = normPlan(student?.type);
    const age = t === 'adulto' ? 'adulto' : t ? 'infantil' : '';
    const byType = age && plans.find((p) => normPlan(p.name) === `${key} ${age}`);
    if (byType) return { plan: byType, how: `pelo tipo do aluno (${student.type})` };
  }
  return { plan: null, how: 'sem correspondência no catálogo' };
}

const eq = (attr, value) => JSON.stringify({ method: 'equal', attribute: attr, values: [value] });

function cell(v) {
  if (v == null) return '';
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/[";\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}
const money = (n) => (n == null || n === '' || !Number.isFinite(Number(n)) ? '' : Number(n).toFixed(2).replace('.', ','));

const academies = academyFilter
  ? await listAll(ACADEMIES_COL, [eq('$id', academyFilter)])
  : await listAll(ACADEMIES_COL);

const rows = [];
const studentKeys = new Set();

for (const academy of academies) {
  const financeConfig = parseFinanceConfigRaw(academy.financeConfig) || { plans: [] };
  const students = await listAll(STUDENTS_COL, [eq('academyId', academy.$id)]);
  if (!students.length) continue;

  const lastPaymentByStudent = new Map();
  if (withPayments) {
    const payments = await listAll(PAYMENTS_COL, [eq('academy_id', academy.$id)]);
    for (const p of payments) {
      const prev = lastPaymentByStudent.get(p.lead_id);
      if (!prev || String(p.reference_month || '') > String(prev.reference_month || '')) lastPaymentByStudent.set(p.lead_id, p);
    }
  }

  console.log(`• ${academy.name || academy.$id}: ${students.length} alunos`);
  for (const s of students) {
    Object.keys(s).forEach((k) => k !== '$permissions' && studentKeys.add(k));
    const pay = lastPaymentByStudent.get(s.$id) || null;
    const { plan, how } = matchPlan(s, financeConfig, pay);
    // Para o cálculo de preço, usa o nome do catálogo encontrado (não altera o banco).
    const sForPrice = plan ? { ...s, plan: plan.name } : s;
    rows.push({
      student: s,
      extra: {
        academia: academy.name || '',
        academia_id: academy.$id,
        plano_catalogo_nome: plan?.name || '',
        plano_correspondencia: how,
        plano_catalogo_preco: money(plan?.price),
        plano_catalogo_isento: plan?.isExempt ? 'sim' : '',
        plano_catalogo_json: plan || '',
        preco_base_aluno: money(resolveStudentPlanBasePrice(sForPrice, financeConfig, pay)),
        preco_final_aluno: money(resolveStudentPlanFinalPrice(sForPrice, financeConfig, pay)),
        ultima_mensalidade_mes: pay?.reference_month || '',
        ultima_mensalidade_status: pay?.status || '',
        ultima_mensalidade_valor_previsto: money(pay?.expected_amount),
        ultima_mensalidade_valor_pago: money(pay?.paid_amount),
        ultima_mensalidade_metodo: pay?.method || '',
      },
    });
  }
}

const preferred = ['$id', 'name', 'phone', 'email', 'cpf', 'birthDate', 'plan', 'plan_price', 'discount_amount', 'turma', 'status'];
const keys = [...preferred.filter((k) => studentKeys.has(k)), ...[...studentKeys].filter((k) => !preferred.includes(k)).sort()];
const extraKeys = rows[0] ? Object.keys(rows[0].extra) : [];

const lines = [[...keys, ...extraKeys].map(cell).join(';')];
for (const { student, extra } of rows) {
  lines.push([...keys.map((k) => cell(student[k])), ...extraKeys.map((k) => cell(extra[k]))].join(';'));
}
fs.writeFileSync(outFile, '\uFEFF' + lines.join('\r\n'), 'utf-8');
console.log(`\n✅ ${rows.length} alunos, ${keys.length + extraKeys.length} colunas → ${path.resolve(outFile)}`);
