// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  buildRecoveryReport,
  classifyReason,
  isOptOutText,
  phoneKey,
  redactRecoveryContacts,
  RECOVERY_GROUPS,
} from '../../lib/recoveryReport.js';

const TODAY = '2026-12-27';

function lead(id, extra = {}) {
  return { $id: id, name: `Lead ${id}`, phone: '37999990000', $createdAt: '2026-05-01T10:00:00.000Z', ...extra };
}
function student(id, extra = {}) {
  return { $id: id, name: `Aluno ${id}`, phone: '37988880000', student_status: 'active', ...extra };
}

describe('phoneKey', () => {
  it('ignora DDI, nono dígito e formatação', () => {
    expect(phoneKey('+55 (37) 99986-5351')).toBe(phoneKey('3799865351'));
    expect(phoneKey('99865351')).toBe('3799865351');
  });
  it('rejeita números curtos', () => {
    expect(phoneKey('1234')).toBeNull();
  });
});

describe('classifyReason', () => {
  it('classifica pelo texto registrado', () => {
    expect(classifyReason('Mudou de cidade')).toBe('mudança');
    expect(classifyReason('Questão financeira')).toBe('dinheiro');
    expect(classifyReason('Cirurgia marcada')).toBe('saúde');
    expect(classifyReason('Sem tempo')).toBe('horário');
    expect(classifyReason('Criança ainda em adaptação')).toBe('adaptação');
  });
  it('sem correspondência ou vazio vira desconhecido', () => {
    expect(classifyReason('Não responde')).toBe('desconhecido');
    expect(classifyReason('')).toBe('desconhecido');
  });
});

describe('isOptOutText', () => {
  it('reconhece pedido de não contato, não desistência das aulas', () => {
    expect(isOptOutText('Pediu para não ligar mais')).toBe(true);
    expect(isOptOutText('Não quer receber mensagens')).toBe(true);
    expect(isOptOutText('Não quer mais frequentar as aulas')).toBe(false);
  });
});

describe('buildRecoveryReport', () => {
  it('separa compareceu, faltou e ex-aluno e ignora quem só agendou', () => {
    const r = buildRecoveryReport({
      todayYmd: TODAY,
      leads: [
        lead('a', { status: 'Compareceu', attended_at: '2026-11-03T10:00:00Z', phone: '37911110001' }),
        lead('b', { status: 'Não Compareceu', missed_at: '2026-10-03T10:00:00Z', phone: '37911110002' }),
        lead('c', { status: 'Agendado', scheduledDate: '2026-12-01', phone: '37911110003' }),
      ],
      students: [student('s', { student_status: 'inactive', exit_date: '2026-09-01', exit_reason: 'Trabalho', phone: '37911110004' })],
    });
    expect(r.summary.byGroup).toEqual({
      [RECOVERY_GROUPS.ATTENDED]: 1,
      [RECOVERY_GROUPS.MISSED]: 1,
      [RECOVERY_GROUPS.FORMER]: 1,
    });
    expect(r.rows.find((x) => x.id === 's').reason).toBe('horário');
  });

  it('presença registrada prevalece sobre status Não Compareceu', () => {
    const r = buildRecoveryReport({
      todayYmd: TODAY,
      leads: [lead('a', { status: 'Não Compareceu', missed_at: '2026-10-01', attended_at: '2026-10-08' })],
    });
    expect(r.rows[0].group).toBe(RECOVERY_GROUPS.ATTENDED);
  });

  it('filtra experimentais pelo ano, mas mantém ex-alunos de qualquer ano', () => {
    const r = buildRecoveryReport({
      todayYmd: TODAY,
      leads: [lead('old', { status: 'Compareceu', attended_at: '2025-03-01' })],
      students: [student('s', { student_status: 'inactive', exit_date: '2025-02-01', phone: '37922220000' })],
    });
    expect(r.rows.map((x) => x.id)).toEqual(['s']);
  });

  it('exclui aluno ativo e matrícula do mês pelo telefone', () => {
    const r = buildRecoveryReport({
      todayYmd: TODAY,
      leads: [
        lead('a', { status: 'Compareceu', attended_at: '2026-11-01', phone: '(37) 9 8888-0000' }),
        lead('b', { status: 'Compareceu', attended_at: '2026-11-01', phone: '37977770000' }),
      ],
      students: [
        student('s1', { phone: '3788880000' }),
        student('s2', { student_status: 'inactive', enrollmentDate: '2026-12-10', phone: '37977770000' }),
      ],
    });
    expect(r.rows).toHaveLength(0);
    expect(r.summary.excluded.excludedActiveOrEnrolled).toBe(3);
  });

  it('exclui pedido de não contato registrado na timeline', () => {
    const r = buildRecoveryReport({
      todayYmd: TODAY,
      leads: [lead('a', { status: 'Compareceu', attended_at: '2026-11-01' })],
      events: [{ lead_id: 'a', type: 'note', text: 'Pediu para sair da lista', at: '2026-11-05' }],
    });
    expect(r.rows).toHaveLength(0);
    expect(r.summary.optOutMatches[0].id).toBe('a');
  });

  it('mantém pessoas diferentes no mesmo telefone com o mesmo grupo_telefone', () => {
    const r = buildRecoveryReport({
      todayYmd: TODAY,
      leads: [
        lead('a', { name: 'Aluna Fictícia', status: 'Compareceu', attended_at: '2026-11-01', phone: '37955550000' }),
        lead('b', { name: 'Irmã Fictícia', status: 'Compareceu', attended_at: '2026-11-02', phone: '37955550000' }),
        lead('c', { name: 'Teste Dois', status: 'Não Compareceu', missed_at: '2026-10-01', phone: '37944440000' }),
        lead('d', { name: 'Teste Dois Sobrenome', status: 'Não Compareceu', missed_at: '2026-09-01', phone: '37944440000' }),
      ],
    });
    const alice = r.rows.find((x) => x.name === 'Aluna Fictícia');
    const valentina = r.rows.find((x) => x.name === 'Irmã Fictícia');
    expect(alice.phoneGroup).toBe(valentina.phoneGroup);
    expect(alice.sharedPhoneWith).toEqual(['Irmã Fictícia']);
    expect(r.rows.filter((x) => x.name.startsWith('Teste Dois'))).toHaveLength(1);
    expect(r.summary.sharedPhoneNumbers).toBe(1);
  });

  it('usa o responsável como contato de menores', () => {
    const r = buildRecoveryReport({
      todayYmd: TODAY,
      leads: [
        lead('a', { type: 'Criança', responsavel: 'Responsável Fictício', status: 'Compareceu', attended_at: '2026-11-01', phone: '37900000001' }),
        lead('b', { type: 'Juniores', status: 'Compareceu', attended_at: '2026-11-01', phone: '37900000002' }),
      ],
    });
    expect(r.rows.find((x) => x.id === 'a').guardian).toBe('Responsável Fictício');
    expect(r.summary.minorsWithoutGuardian).toBe(1);
  });

  it('último contato considera conversa pelo telefone', () => {
    const r = buildRecoveryReport({
      todayYmd: TODAY,
      leads: [lead('a', { status: 'Compareceu', attended_at: '2026-11-01', phone: '37933330000' })],
      conversations: [{ phone_number: '5537933330000', last_user_msg_at: '2026-12-20T12:00:00Z' }],
    });
    expect(r.rows[0].lastContact).toBe('2026-12-20');
  });
});

describe('redactRecoveryContacts', () => {
  it('oculta telefone e responsável', () => {
    const r = redactRecoveryContacts({ rows: [{ phone: '(37) 9999-0000', guardian: 'Ana', name: 'X' }] });
    expect(r.rows[0]).toMatchObject({ phone: '•••', guardian: '•••', name: 'X' });
    expect(r.contactsRedacted).toBe(true);
  });
});
