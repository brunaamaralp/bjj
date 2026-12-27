/**
 * Lista de recuperação (Relatórios → Recuperação).
 *
 * Funções puras: recebem leads, alunos, eventos da timeline e conversas já
 * filtrados pela academia e devolvem as linhas e o resumo. Sem acesso a banco.
 *
 * Grupos:
 * - experimental_attended: fez a experimental no ano e não virou aluno
 *   (`attended_at` preenchido ou status "Compareceu").
 * - experimental_missed: faltou à experimental no ano
 *   (status "Não Compareceu" ou `missed_at`, sem presença registrada).
 * - former_student: aluno com `student_status` diferente de `active` (qualquer ano).
 *
 * Exclui alunos ativos e matrículas do mês corrente (por id e telefone) e quem
 * tem pedido de não contato registrado em motivo/notas. Mantém uma linha por
 * pessoa; quem divide telefone recebe o mesmo `phoneGroup`.
 */

export const RECOVERY_GROUPS = {
  ATTENDED: 'experimental_attended',
  MISSED: 'experimental_missed',
  FORMER: 'former_student',
};

export const RECOVERY_GROUP_LABELS = {
  [RECOVERY_GROUPS.ATTENDED]: 'Experimental: compareceu',
  [RECOVERY_GROUPS.MISSED]: 'Experimental: agendou e não foi',
  [RECOVERY_GROUPS.FORMER]: 'Ex-aluno',
};

export const RECOVERY_REASONS = ['horário', 'dinheiro', 'saúde', 'adaptação', 'mudança', 'desconhecido'];

const GROUP_ORDER = {
  [RECOVERY_GROUPS.ATTENDED]: 0,
  [RECOVERY_GROUPS.MISSED]: 1,
  [RECOVERY_GROUPS.FORMER]: 2,
};

const DEFAULT_DDD = '37';

export function foldText(s) {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function digits(s) {
  return String(s ?? '').replace(/\D/g, '');
}

/** Telefone sem DDI e sem zero à esquerda. */
export function normalizePhone(raw) {
  let p = digits(raw);
  if (p.startsWith('55') && (p.length === 12 || p.length === 13)) p = p.slice(2);
  return p.replace(/^0+/, '');
}

/**
 * Chave para comparar telefones: DDD + últimos 8 dígitos.
 * Ignora o 9º dígito (cadastros antigos sem ele) e assume DDD padrão quando falta.
 */
export function phoneKey(raw, defaultDdd = DEFAULT_DDD) {
  const p = normalizePhone(raw);
  if (p.length < 8) return null;
  const ddd = p.length === 10 || p.length === 11 ? p.slice(0, 2) : defaultDdd;
  return ddd + p.slice(-8);
}

export function formatPhone(raw) {
  const p = normalizePhone(raw);
  if (p.length === 11) return `(${p.slice(0, 2)}) ${p.slice(2, 7)}-${p.slice(7)}`;
  if (p.length === 10) return `(${p.slice(0, 2)}) ${p.slice(2, 6)}-${p.slice(6)}`;
  return p;
}

/** YYYY-MM-DD a partir de ISO, YYYY-MM-DD ou DD/MM/YYYY; '' se inválido. */
export function toYmd(v) {
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[0];
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return '';
}

const OPT_OUT_RE = new RegExp(
  [
    'nao (quer|deseja) (mais )?(receber )?(contato|mensage|ligac)',
    'nao (ligar|mandar mais|enviar mais|entrar em contato)',
    'par(ar|e) de (mandar|enviar|ligar)',
    'sair da lista',
    'remov(er|a) da lista',
    'descadastr',
    'me bloque',
    'bloqueou',
    'nao me (ligue|mande|chame)',
  ].join('|')
);

export function isOptOutText(text) {
  return OPT_OUT_RE.test(foldText(text));
}

const REASON_RULES = [
  ['mudança', /mudanca|mudou|mudar|outra cidade|se mudando/],
  ['saúde', /saude|lesao|lesionad|cirurgia|medic|doen|gravid|machuc|joelho|ombro/],
  ['dinheiro', /financeir|inadimpl|preco|caro|dinheiro|nao quis pagar|pagar|valor|desempreg/],
  ['horário', /horario|sem tempo|^tempo$|trabalh|estudo|faculdade|rotina|turno|escala/],
  ['adaptação', /adapt|sem a mae|sem o pai|medo|timid|nao gostou|chor/],
];

/** Classifica só pelo motivo registrado; sem correspondência → "desconhecido". */
export function classifyReason(...texts) {
  const t = texts
    .filter(Boolean)
    .map((x) => foldText(x).trim())
    .join(' | ');
  if (!t) return 'desconhecido';
  for (const [label, re] of REASON_RULES) {
    if (re.test(t)) return label;
  }
  return 'desconhecido';
}

function isMinor(doc) {
  const type = String(doc?.type || '').trim();
  return type === 'Criança' || type === 'Juniores';
}

function guardianName(doc) {
  return String(doc?.responsavel || doc?.parentName || '').trim();
}

function firstName(name) {
  return foldText(name).trim().split(/\s+/)[0] || '';
}

function maxYmd(values) {
  let best = '';
  for (const v of values) {
    const y = toYmd(v);
    if (y && y > best) best = y;
  }
  return best;
}

const CONTACT_EVENT_TYPES = new Set(['note', 'followup_done', 'whatsapp_sent', 'message', 'contact']);

/**
 * @param {{
 *   leads?: object[];
 *   students?: object[];
 *   events?: object[];
 *   conversations?: object[];
 *   year?: number|string;
 *   todayYmd?: string;
 *   defaultDdd?: string;
 * }} input
 */
export function buildRecoveryReport(input = {}) {
  const leads = Array.isArray(input.leads) ? input.leads : [];
  const students = Array.isArray(input.students) ? input.students : [];
  const events = Array.isArray(input.events) ? input.events : [];
  const conversations = Array.isArray(input.conversations) ? input.conversations : [];
  const todayYmd = toYmd(input.todayYmd) || new Date().toISOString().slice(0, 10);
  const year = String(input.year || todayYmd.slice(0, 4));
  const currentMonth = todayYmd.slice(0, 7);
  const ddd = input.defaultDdd || DEFAULT_DDD;
  const key = (raw) => phoneKey(raw, ddd);

  const eventsByPerson = new Map();
  for (const e of events) {
    const id = String(e?.lead_id || '');
    if (!id) continue;
    if (!eventsByPerson.has(id)) eventsByPerson.set(id, []);
    eventsByPerson.get(id).push(e);
  }
  const convByPerson = new Map();
  const convByPhone = new Map();
  for (const c of conversations) {
    const id = String(c?.lead_id || '');
    if (id) {
      if (!convByPerson.has(id)) convByPerson.set(id, []);
      convByPerson.get(id).push(c);
    }
    const k = key(c?.phone_number);
    if (k) {
      if (!convByPhone.has(k)) convByPhone.set(k, []);
      convByPhone.get(k).push(c);
    }
  }

  const activeStudents = students.filter((s) => String(s?.student_status || '') === 'active');
  const enrolledThisMonth = students.filter(
    (s) => toYmd(s?.enrollmentDate).slice(0, 7) === currentMonth
  );
  const excludedIds = new Set([...activeStudents, ...enrolledThisMonth].map((s) => s.$id));
  const excludedPhones = new Set();
  for (const s of [...activeStudents, ...enrolledThisMonth]) {
    const k = key(s?.phone);
    if (k) excludedPhones.add(k);
    if (isMinor(s)) {
      const ek = key(s?.emergencyPhone);
      if (ek) excludedPhones.add(ek);
    }
  }
  const studentPhones = new Set(students.map((s) => key(s?.phone)).filter(Boolean));

  const counters = {
    excludedActiveOrEnrolled: 0,
    excludedOptOut: 0,
    formerStudentFromLead: 0,
    mergedSamePerson: 0,
    experimentalWithoutDate: 0,
  };
  const optOutMatches = [];

  function personTexts(doc) {
    const out = [doc?.lostReason, doc?.exit_reason, doc?.exit_notes];
    for (const e of eventsByPerson.get(doc.$id) || []) out.push(e?.text);
    return out.filter(Boolean).map(String);
  }

  function lastContact(doc) {
    const values = [doc?.last_contact_at, doc?.last_whatsapp_activity_at, doc?.last_note_at];
    for (const e of eventsByPerson.get(doc.$id) || []) {
      if (CONTACT_EVENT_TYPES.has(String(e?.type || ''))) values.push(e?.at || e?.$createdAt);
    }
    const k = key(doc?.phone || doc?.phone_number);
    const convs = [...(convByPerson.get(doc.$id) || []), ...(k ? convByPhone.get(k) || [] : [])];
    for (const c of convs) values.push(c?.last_user_msg_at, c?.updated_at);
    return maxYmd(values);
  }

  function lastNote(doc) {
    let best = null;
    for (const e of eventsByPerson.get(doc.$id) || []) {
      if (String(e?.type || '') !== 'note' || !e?.text) continue;
      const at = String(e.at || e.$createdAt || '');
      if (!best || at > best.at) best = { at, text: String(e.text) };
    }
    return best ? best.text.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  }

  const rows = [];
  function addRow(group, doc, { experimentalDate = '', exitDate = '', reasonText = '', reason }) {
    const phoneRaw = doc?.phone || doc?.phone_number || '';
    const k = key(phoneRaw);
    if (excludedIds.has(doc.$id) || (k && excludedPhones.has(k))) {
      counters.excludedActiveOrEnrolled += 1;
      return;
    }
    const optOut = personTexts(doc).find((t) => isOptOutText(t));
    if (optOut) {
      counters.excludedOptOut += 1;
      optOutMatches.push({ id: doc.$id, name: String(doc?.name || '').trim(), text: optOut.slice(0, 160) });
      return;
    }
    const minor = isMinor(doc);
    const guardian = minor ? guardianName(doc) : '';
    rows.push({
      id: doc.$id,
      group,
      groupLabel: RECOVERY_GROUP_LABELS[group],
      name: String(doc?.name || '').trim(),
      guardian,
      minorWithoutGuardian: minor && !guardian,
      phone: formatPhone(phoneRaw),
      phoneKey: k,
      turma: String(doc?.turma || '').trim(),
      experimentalDate,
      exitDate,
      lastContact: lastContact(doc),
      reason,
      reasonText: String(reasonText || '').trim(),
      lastNote: lastNote(doc),
      sortDate: exitDate || experimentalDate || '',
    });
  }

  for (const l of leads) {
    const attended = toYmd(l?.attended_at);
    const missed = toYmd(l?.missed_at);
    const scheduled = toYmd(l?.scheduledDate);
    const status = String(l?.status || '');
    let group;
    let experimentalDate;
    if (attended || status === 'Compareceu') {
      group = RECOVERY_GROUPS.ATTENDED;
      experimentalDate = attended || scheduled;
    } else if (status === 'Não Compareceu' || missed) {
      group = RECOVERY_GROUPS.MISSED;
      experimentalDate = missed || scheduled;
    } else {
      continue;
    }
    const refYear = (experimentalDate || toYmd(l?.$createdAt)).slice(0, 4);
    if (refYear !== year) continue;
    const k = key(l?.phone || l?.phone_number);
    if (k && studentPhones.has(k) && !excludedPhones.has(k)) {
      counters.formerStudentFromLead += 1;
      continue;
    }
    if (!experimentalDate) counters.experimentalWithoutDate += 1;
    const reasonText = String(l?.lostReason || '').trim();
    addRow(group, l, { experimentalDate, reasonText, reason: classifyReason(reasonText) });
  }

  for (const s of students) {
    if (String(s?.student_status || '') === 'active') continue;
    const reasonText = [s?.exit_reason, s?.exit_notes].filter(Boolean).join(' — ');
    addRow(RECOVERY_GROUPS.FORMER, s, {
      experimentalDate: toYmd(s?.attended_at),
      exitDate: toYmd(s?.exit_date),
      reasonText,
      reason: classifyReason(s?.exit_reason, s?.exit_notes),
    });
  }

  rows.sort((a, b) => {
    const d = (b.sortDate || '').localeCompare(a.sortDate || '');
    return d !== 0 ? d : (b.lastContact || '').localeCompare(a.lastContact || '');
  });

  // Mesma pessoa (mesmo telefone e mesmo primeiro nome): mantém o registro mais recente.
  const seenPerson = new Set();
  const unique = [];
  for (const r of rows) {
    const personKey = r.phoneKey ? `${r.phoneKey}|${firstName(r.name)}` : null;
    if (personKey && seenPerson.has(personKey)) {
      counters.mergedSamePerson += 1;
      continue;
    }
    if (personKey) seenPerson.add(personKey);
    unique.push(r);
  }

  unique.sort((a, b) => {
    const g = GROUP_ORDER[a.group] - GROUP_ORDER[b.group];
    return g !== 0 ? g : (b.sortDate || '').localeCompare(a.sortDate || '');
  });

  const phoneGroups = new Map();
  const phoneCount = new Map();
  for (const r of unique) {
    if (!r.phoneKey) continue;
    phoneCount.set(r.phoneKey, (phoneCount.get(r.phoneKey) || 0) + 1);
    if (!phoneGroups.has(r.phoneKey)) phoneGroups.set(r.phoneKey, `T${String(phoneGroups.size + 1).padStart(3, '0')}`);
  }
  for (const r of unique) {
    r.phoneGroup = r.phoneKey ? phoneGroups.get(r.phoneKey) : '';
    r.sharedPhoneWith = r.phoneKey && phoneCount.get(r.phoneKey) > 1
      ? unique.filter((x) => x !== r && x.phoneKey === r.phoneKey).map((x) => x.name)
      : [];
  }

  const byGroup = Object.fromEntries(Object.values(RECOVERY_GROUPS).map((g) => [g, 0]));
  const byReason = Object.fromEntries(RECOVERY_REASONS.map((r) => [r, 0]));
  const byGroupReason = Object.fromEntries(
    Object.values(RECOVERY_GROUPS).map((g) => [g, Object.fromEntries(RECOVERY_REASONS.map((r) => [r, 0]))])
  );
  for (const r of unique) {
    byGroup[r.group] += 1;
    byReason[r.reason] += 1;
    byGroupReason[r.group][r.reason] += 1;
  }
  const sharedCounts = [...phoneCount.values()].filter((n) => n > 1);

  return {
    year: Number(year),
    month: currentMonth,
    rows: unique.map((r) => {
      const rest = { ...r };
      delete rest.phoneKey;
      delete rest.sortDate;
      return rest;
    }),
    summary: {
      total: unique.length,
      byGroup,
      byReason,
      byGroupReason,
      phoneNumbers: phoneGroups.size,
      sharedPhoneNumbers: sharedCounts.length,
      peopleOnSharedPhones: sharedCounts.reduce((a, n) => a + n, 0),
      withoutPhone: unique.filter((r) => !r.phoneGroup).length,
      withoutTurma: unique.filter((r) => !r.turma).length,
      withoutLastContact: unique.filter((r) => !r.lastContact).length,
      minorsWithoutGuardian: unique.filter((r) => r.minorWithoutGuardian).length,
      excluded: {
        activeStudents: activeStudents.length,
        enrolledThisMonth: enrolledThisMonth.length,
        ...counters,
      },
      optOutMatches,
    },
  };
}

/** Remove contato (telefone e responsável) para quem não pode ver dados de contato. */
export function redactRecoveryContacts(report) {
  return {
    ...report,
    contactsRedacted: true,
    rows: report.rows.map((r) => ({ ...r, phone: r.phone ? '•••' : '', guardian: r.guardian ? '•••' : '' })),
  };
}
