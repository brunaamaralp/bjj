/**
 * Ferramentas (somente leitura) expostas ao Claude pelo conector MCP do Nave.
 * Reaproveitam a lógica de Relatórios (`aggregateLeadsReport`) e de Retornos (`followupState`).
 */
import { Query } from 'node-appwrite';
import { aggregateLeadsReport } from '../reportsAggregate.js';
import { fetchAllCollectionDocuments, fetchAllReportPeople } from '../reportsPeople.js';
import { LEAD_STATUS } from '../../../src/lib/leadStatus.js';
import { mapAppwriteDocToLead } from '../../../src/lib/mapAppwriteLeadDoc.js';
import {
  FOLLOWUP_AGENDA_MAX_DAYS,
  enrichFollowUpLeads,
  isFollowUpLead,
  sortFollowupsByTemperature,
} from '../../../src/lib/followupState.js';
import { buildFollowupEventMapsFromDocs } from '../../../src/lib/followupEventsMaps.js';
import { readFollowupPlaybook } from '../../../src/lib/followupPlaybookDefaults.js';

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 400;
const DEFAULT_LIST_LIMIT = 200;
const MAX_LIST_LIMIT = 500;
const FOLLOWUP_MAX_DAYS_OLD = 30;
const FOLLOWUP_EVENT_TYPES = ['followup_done', 'followup_contact', 'followup_snooze', 'whatsapp_template_sent'];

const TEMPERATURE_PT = { critical: 'critico', cooling: 'esfriando', on_track: 'em_dia' };

export class McpToolError extends Error {}

/* ───────────────────────── datas (fuso da academia) ───────────────────────── */

/** Offset fixo do fuso (Brasil sem horário de verão desde 2019). */
export function tzOffset() {
  const raw = String(process.env.NAVE_MCP_TZ_OFFSET || '-03:00').trim();
  return /^[+-]\d{2}:\d{2}$/.test(raw) ? raw : '-03:00';
}

function offsetMinutes(off) {
  const sign = off.startsWith('-') ? -1 : 1;
  const [h, m] = off.slice(1).split(':').map(Number);
  return sign * (h * 60 + m);
}

/** YYYY-MM-DD de hoje no fuso da academia. */
export function todayYmd(now = new Date(), off = tzOffset()) {
  return new Date(now.getTime() + offsetMinutes(off) * 60000).toISOString().slice(0, 10);
}

export function addDaysYmd(ymd, days) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetweenYmd(a, b) {
  return Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86400000);
}

/**
 * Valida/normaliza período. Padrão: últimos `defaultDays` dias até hoje.
 * @returns {{ de: string, ate: string }}
 */
export function resolvePeriod(args, defaultDays, now = new Date()) {
  const hoje = todayYmd(now);
  const ate = args?.ate ? String(args.ate).trim() : hoje;
  const de = args?.de ? String(args.de).trim() : addDaysYmd(ate, -(defaultDays - 1));
  if (!YMD_RE.test(de) || !YMD_RE.test(ate)) {
    throw new McpToolError('Datas devem estar no formato AAAA-MM-DD.');
  }
  const span = daysBetweenYmd(de, ate);
  if (span < 0) throw new McpToolError('"de" deve ser anterior ou igual a "ate".');
  if (span > MAX_RANGE_DAYS) throw new McpToolError(`Período máximo: ${MAX_RANGE_DAYS} dias.`);
  return { de, ate };
}

const startIso = (ymd) => `${ymd}T00:00:00.000${tzOffset()}`;
const endIso = (ymd) => `${ymd}T23:59:59.999${tzOffset()}`;

function clampLimit(raw) {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LIST_LIMIT;
  return Math.min(n, MAX_LIST_LIMIT);
}

const pct = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : null);

function leadLink(id) {
  const base = String(process.env.NAVE_APP_URL || '').trim().replace(/\/+$/, '');
  return base ? `${base}/lead/${id}` : undefined;
}

/* ───────────────────────── carga de dados ───────────────────────── */

async function loadLeadsAndStudents(ctx) {
  const { databases, dbId, collections, academyId } = ctx;
  const [leads, students] = await Promise.all([
    collections.leads
      ? fetchAllCollectionDocuments(databases, dbId, collections.leads, [Query.equal('academyId', academyId)])
      : [],
    collections.students
      ? fetchAllCollectionDocuments(databases, dbId, collections.students, [Query.equal('academyId', academyId)])
      : [],
  ]);
  return { leads, students };
}

/* ───────────────────────── resumo_experimentais ───────────────────────── */

/**
 * @param {object[]} leadDocs
 * @param {object[]} studentDocs
 * @param {{ de: string, ate: string, hoje: string }} period
 */
export function buildExperimentalSummary(leadDocs, studentDocs, { de, ate, hoje }) {
  const studentsById = new Map((studentDocs || []).map((s) => [s.$id, s]));
  const seen = new Set();
  const items = [];

  const inPeriod = (ymd) => {
    const d = String(ymd || '').slice(0, 10);
    return YMD_RE.test(d) && d >= de && d <= ate;
  };

  const toItem = (doc, student) => {
    const status = String(doc.status || '').trim();
    const convertedAt = doc.converted_at || student?.converted_at || null;
    const matriculado = Boolean(student) || status === LEAD_STATUS.CONVERTED || Boolean(convertedAt);
    const attendedAt = doc.attended_at || student?.attended_at || null;
    const compareceu = Boolean(attendedAt) || status === LEAD_STATUS.COMPLETED;
    const faltou = !compareceu && (Boolean(doc.missed_at) || status === LEAD_STATUS.MISSED);
    const dataAula = String(doc.scheduledDate || student?.scheduledDate || '').slice(0, 10);

    let situacao;
    if (matriculado) situacao = 'matriculado';
    else if (status === LEAD_STATUS.LOST) situacao = 'nao_fechou';
    else if (compareceu) situacao = 'compareceu';
    else if (faltou) situacao = 'faltou';
    else situacao = dataAula >= hoje ? 'agendada' : 'sem_registro';

    return {
      id: doc.$id,
      nome: doc.name || student?.name || '',
      telefone: doc.phone || doc.phone_number || student?.phone || '',
      tipo: doc.type || student?.type || '',
      data_aula: dataAula,
      horario: doc.scheduledTime || student?.scheduledTime || '',
      situacao,
      compareceu,
      etapa_funil: doc.pipeline_stage || (matriculado ? 'Matriculado' : ''),
      professor: doc.experimental_professor_name || student?.experimental_professor_name || '',
      responsavel: doc.assigned_name || '',
      origem: doc.origin || student?.source_origin || '',
      data_matricula: student?.enrollmentDate || (convertedAt ? String(convertedAt).slice(0, 10) : ''),
      ultimo_contato: doc.last_contact_at || doc.last_whatsapp_activity_at || '',
      motivo_perda: doc.lostReason || '',
      link: leadLink(doc.$id),
    };
  };

  for (const doc of leadDocs || []) {
    if (String(doc.origin || '').trim() === 'Planilha') continue;
    if (!inPeriod(doc.scheduledDate)) continue;
    seen.add(doc.$id);
    items.push(toItem(doc, studentsById.get(doc.$id)));
  }
  for (const s of studentDocs || []) {
    if (seen.has(s.$id) || !inPeriod(s.scheduledDate)) continue;
    items.push(toItem({ $id: s.$id, status: LEAD_STATUS.CONVERTED }, s));
  }

  items.sort((a, b) => (a.data_aula + a.horario).localeCompare(b.data_aula + b.horario));

  const count = (k) => items.filter((i) => i.situacao === k).length;
  const realizadas = items.filter((i) => i.situacao !== 'agendada').length;
  const compareceram = items.filter((i) => i.compareceu).length;
  const matriculadosQueVieram = items.filter((i) => i.compareceu && i.situacao === 'matriculado').length;

  return {
    periodo: { de, ate },
    totais: {
      experimentais: items.length,
      agendadas_futuras: count('agendada'),
      compareceram,
      faltaram: count('faltou'),
      sem_registro_de_presenca: count('sem_registro'),
      matricularam: count('matriculado'),
      nao_fecharam: count('nao_fechou'),
      aguardando_decisao: count('compareceu'),
      taxa_comparecimento_pct: pct(compareceram, realizadas),
      taxa_matricula_apos_aula_pct: pct(matriculadosQueVieram, compareceram),
    },
    definicoes: {
      taxa_comparecimento_pct: 'compareceram ÷ experimentais com data já passada (exclui agendadas futuras)',
      taxa_matricula_apos_aula_pct: 'matriculados que compareceram ÷ compareceram',
      aguardando_decisao: 'compareceram e ainda não matricularam nem foram marcados como "Não fechou"',
    },
    itens: items,
  };
}

async function resumoExperimentais(args, ctx) {
  const hoje = todayYmd(ctx.now);
  const { de, ate } = resolvePeriod(args, 7, ctx.now);
  const { leads, students } = await loadLeadsAndStudents(ctx);
  const out = buildExperimentalSummary(leads, students, { de, ate, hoje });
  const limit = clampLimit(args?.limite);
  if (out.itens.length > limit) {
    out.itens_truncados = out.itens.length - limit;
    out.itens = out.itens.slice(0, limit);
  }
  return out;
}

/* ───────────────────────── followups_pendentes ───────────────────────── */

/**
 * @param {object[]} leadDocs
 * @param {object[]} eventDocs — lead_events (tipos de follow-up)
 * @param {object | null} playbook
 * @param {{ now: Date, incluirAntigos: boolean }} opts
 */
export function buildPendingFollowups(leadDocs, eventDocs, playbook, { now, incluirAntigos }) {
  const statusSet = new Set(Object.values(LEAD_STATUS));
  const leads = (leadDocs || [])
    .map((d) => {
      const lead = mapAppwriteDocToLead(d, statusSet);
      return { ...lead, assignedName: d.assigned_name || '', lastContactAt: d.last_contact_at || '' };
    })
    .filter(isFollowUpLead);

  const maps = buildFollowupEventMapsFromDocs(eventDocs);
  const enriched = enrichFollowUpLeads(leads, {
    followupDoneByLead: maps.doneByLead,
    followupContactByLead: maps.contactByLead,
    followupSnoozeUntilByLead: maps.snoozeUntilByLead,
    playbook: playbook || undefined,
    now,
  });

  const maxDays = incluirAntigos ? FOLLOWUP_MAX_DAYS_OLD : FOLLOWUP_AGENDA_MAX_DAYS;
  const pending = enriched
    .filter((l) => !l.doneForCurrentClass && !l.isSnoozed && l.daysAgo >= 0 && l.daysAgo < maxDays)
    .sort(sortFollowupsByTemperature);

  const itens = pending.map((l) => ({
    id: l.id,
    nome: l.name || '',
    telefone: l.phone || '',
    tipo: l.type || '',
    situacao: l.status === LEAD_STATUS.MISSED ? 'faltou' : 'compareceu',
    data_aula: l.scheduledDate || '',
    dias_desde_aula: l.daysAgo,
    temperatura: TEMPERATURE_PT[l.temperature] || l.temperature,
    teve_contato_apos_aula: Boolean(l.hasContactInCycle),
    proxima_acao: l.nextActionLabel || '',
    responsavel: l.assignedName,
    professor: l.experimentalProfessorName || '',
    ultimo_contato: l.lastContactAt || l.lastWhatsappActivityAt || '',
    link: leadLink(l.id),
  }));

  const byTemp = { critico: 0, esfriando: 0, em_dia: 0 };
  for (const i of itens) if (i.temperatura in byTemp) byTemp[i.temperatura] += 1;

  return {
    referencia: todayYmd(now),
    janela_dias: maxDays,
    totais: { pendentes: itens.length, ...byTemp },
    definicoes: {
      critico: '3+ dias sem retorno adequado — priorizar hoje',
      esfriando: 'vale retomar hoje',
      em_dia: 'já houve retorno ou ainda está no prazo do playbook',
      observacao:
        'Mesma regra do painel "Retornos" do Nave. Exclui quem já matriculou, quem foi marcado como concluído ou adiado.',
    },
    itens,
  };
}

async function followupsPendentes(args, ctx) {
  const { databases, dbId, collections, academyId } = ctx;
  const now = ctx.now || new Date();
  const incluirAntigos = args?.incluir_antigos === true;
  const maxDays = incluirAntigos ? FOLLOWUP_MAX_DAYS_OLD : FOLLOWUP_AGENDA_MAX_DAYS;

  const leadQueries = [Query.equal('academyId', academyId)];
  const cutoff = new Date(now.getTime() - (maxDays + 1) * 86400000).toISOString();

  const [leadDocs, eventDocs, academy] = await Promise.all([
    fetchAllCollectionDocuments(databases, dbId, collections.leads, leadQueries),
    collections.leadEvents
      ? fetchAllCollectionDocuments(databases, dbId, collections.leadEvents, [
          Query.equal('academy_id', [academyId]),
          Query.equal('type', FOLLOWUP_EVENT_TYPES),
          Query.greaterThan('at', cutoff),
          Query.orderDesc('at'),
        ])
      : [],
    collections.academies
      ? databases.getDocument(dbId, collections.academies, academyId).catch(() => null)
      : null,
  ]);

  const playbook = readFollowupPlaybook(academy?.settings ?? null);
  const out = buildPendingFollowups(leadDocs, eventDocs, playbook, { now, incluirAntigos });
  const limit = clampLimit(args?.limite);
  if (out.itens.length > limit) {
    out.itens_truncados = out.itens.length - limit;
    out.itens = out.itens.slice(0, limit);
  }
  return out;
}

/* ───────────────────────── indicadores_conversao ───────────────────────── */

function delta(current, previous) {
  const c = Number(current) || 0;
  const p = Number(previous) || 0;
  return {
    atual: c,
    anterior: p,
    variacao: c - p,
    variacao_pct: p > 0 ? Math.round(((c - p) / p) * 1000) / 10 : null,
    tendencia: c > p ? 'subindo' : c < p ? 'caindo' : 'estavel',
  };
}

/**
 * Resume o payload de aggregateLeadsReport (sem listas de pessoas).
 */
export function summarizeIndicators(agg, { de, ate, prevDe, prevAte, agrupamento }) {
  const m = agg.metrics;
  const comp = m.completed.current;
  const compPrev = m.completed.previous;
  const sched = m.scheduled.current;
  const schedPrev = m.scheduled.previous;
  const conv = m.converted.current;
  const convPrev = m.converted.previous;

  return {
    periodo: { de, ate },
    periodo_anterior: { de: prevDe, ate: prevAte },
    indicadores: {
      novos_leads: delta(m.newLeads.current, m.newLeads.previous),
      experimentais_agendadas: delta(sched, schedPrev),
      compareceram: delta(comp, compPrev),
      faltaram: delta(m.missed.current, m.missed.previous),
      novos_alunos: delta(conv, convPrev),
      taxa_conversao_lead_para_aluno_pct: delta(m.conversionRate.current, m.conversionRate.previous),
      taxa_comparecimento_pct: delta(pct(comp, sched) ?? 0, pct(compPrev, schedPrev) ?? 0),
      taxa_fechamento_pos_aula_pct: delta(pct(conv, comp) ?? 0, pct(convPrev, compPrev) ?? 0),
    },
    alunos: {
      ativos_inicio: agg.studentMetrics.activeAtStart,
      ativos_fim: agg.studentMetrics.activeAtEnd,
      saidas: delta(agg.studentMetrics.deactivations, agg.studentMetrics.previous.deactivations),
      churn_pct: delta(agg.studentMetrics.churnRate, agg.studentMetrics.previous.churnRate),
    },
    serie: {
      agrupamento,
      buckets: (agg.chartComparison || []).map((b, i) => ({
        inicio: b.label,
        novos_leads: b.newLeads,
        agendadas: b.scheduled,
        novos_alunos: b.converted,
        taxa_conversao_pct: agg.conversionSeries?.[i]?.rate ?? null,
        anterior: {
          novos_leads: b.prevNewLeads,
          agendadas: b.prevScheduled,
          novos_alunos: b.prevConverted,
          taxa_conversao_pct: agg.conversionSeries?.[i]?.previousRate ?? null,
        },
      })),
    },
    tempo_medio_funil_dias: agg.funnelTiming
      ? {
          lead_ate_agendar: agg.funnelTiming.createdToScheduled,
          agendar_ate_aula: agg.funnelTiming.scheduledToAttended,
          aula_ate_matricula: agg.funnelTiming.attendedToConverted,
          total: agg.funnelTiming.total,
        }
      : null,
    por_professor: agg.experimentalByProfessor ?? null,
    definicoes: {
      taxa_conversao_lead_para_aluno_pct: 'novos alunos ÷ novos leads no período (mesma fórmula da tela Relatórios)',
      taxa_comparecimento_pct: 'compareceram ÷ experimentais agendadas no período',
      taxa_fechamento_pos_aula_pct: 'novos alunos ÷ compareceram no período (aproximação: as datas podem cair em períodos diferentes)',
      tendencia: 'comparação com o período anterior de mesma duração',
    },
  };
}

async function indicadoresConversao(args, ctx) {
  const { de, ate } = resolvePeriod(args, 30, ctx.now);
  const len = daysBetweenYmd(de, ate) + 1;
  const prevAte = addDaysYmd(de, -1);
  const prevDe = addDaysYmd(prevAte, -(len - 1));
  const agrupamento = args?.agrupamento === 'mensal' ? 'mensal' : 'semanal';

  const people = await fetchAllReportPeople(ctx.databases, ctx.dbId, ctx.academyId, {});
  const agg = aggregateLeadsReport(people, {
    from: startIso(de),
    to: endIso(ate),
    prevFrom: startIso(prevDe),
    prevTo: endIso(prevAte),
    chartMode: agrupamento === 'mensal' ? 'monthly' : 'weekly',
  });
  return summarizeIndicators(agg, { de, ate, prevDe, prevAte, agrupamento });
}

/* ───────────────────────── catálogo ───────────────────────── */

const periodProps = {
  de: { type: 'string', description: 'Data inicial AAAA-MM-DD (inclusiva).' },
  ate: { type: 'string', description: 'Data final AAAA-MM-DD (inclusiva). Padrão: hoje.' },
};
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const MCP_TOOLS = [
  {
    name: 'resumo_experimentais',
    title: 'Resumo de aulas experimentais',
    description:
      'Lista as aulas experimentais com data no período (padrão: últimos 7 dias) e a situação de cada pessoa: agendada, compareceu (aguardando decisão), faltou, matriculado ou não fechou. Inclui telefone, professor, responsável e totais (comparecimento e matrícula após a aula).',
    inputSchema: {
      type: 'object',
      properties: {
        ...periodProps,
        limite: { type: 'integer', description: `Máximo de pessoas na lista (padrão ${DEFAULT_LIST_LIMIT}, máx. ${MAX_LIST_LIMIT}).` },
      },
      additionalProperties: false,
    },
    annotations: { title: 'Resumo de aulas experimentais', ...readOnly },
    run: resumoExperimentais,
  },
  {
    name: 'followups_pendentes',
    title: 'Follow-ups pendentes',
    description:
      'Quem fez (ou faltou) a aula experimental e ainda precisa de retorno da equipe para tentar o fechamento, ordenado por prioridade (crítico, esfriando, em dia), com dias desde a aula, se já houve contato, próxima ação do playbook e responsável. Usa a mesma regra do painel de Retornos do Nave.',
    inputSchema: {
      type: 'object',
      properties: {
        incluir_antigos: {
          type: 'boolean',
          description: `Incluir aulas de ${FOLLOWUP_AGENDA_MAX_DAYS} a ${FOLLOWUP_MAX_DAYS_OLD} dias atrás (fora da agenda padrão).`,
        },
        limite: { type: 'integer', description: `Máximo de pessoas na lista (padrão ${DEFAULT_LIST_LIMIT}).` },
      },
      additionalProperties: false,
    },
    annotations: { title: 'Follow-ups pendentes', ...readOnly },
    run: followupsPendentes,
  },
  {
    name: 'indicadores_conversao',
    title: 'Indicadores de conversão',
    description:
      'Indicadores do funil no período (padrão: últimos 30 dias) comparados ao período anterior de mesma duração: novos leads, experimentais agendadas, comparecimentos, faltas, novos alunos, taxa de conversão, taxa de comparecimento, fechamento pós-aula, churn, série semanal ou mensal, tempo médio do funil e resultado por professor. Cada indicador traz tendência (subindo, caindo, estável).',
    inputSchema: {
      type: 'object',
      properties: {
        ...periodProps,
        agrupamento: { type: 'string', enum: ['semanal', 'mensal'], description: 'Agrupamento da série. Padrão: semanal.' },
      },
      additionalProperties: false,
    },
    annotations: { title: 'Indicadores de conversão', ...readOnly },
    run: indicadoresConversao,
  },
];

export function listToolDescriptors() {
  return MCP_TOOLS.map((tool) => {
    const d = { ...tool };
    delete d.run;
    return d;
  });
}

export function findTool(name) {
  return MCP_TOOLS.find((t) => t.name === name) || null;
}
