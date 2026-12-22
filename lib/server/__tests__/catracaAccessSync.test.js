import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decideCatracaAcesso, isStudentFrozenOn } from '../../catracaAcesso.js';
import { syncCatracaAcessoAluno } from '../catracaAccessSync.js';
import { createCatracaCommandService } from '../catracaCommands.js';
import { memoryStore } from './catracaMemoryStore.js';

const TODAY = '2026-12-08';

describe('decideCatracaAcesso', () => {
  const cfgOn = { block_overdue_access: true };
  const cfgOff = { block_overdue_access: false };
  const ativo = { student_status: 'active', overdue: false };

  it('aluno ativo, em dia e sem trancamento: libera', () => {
    expect(decideCatracaAcesso({ student: ativo, config: cfgOn, todayYmd: TODAY })).toEqual({ bloquear: false, motivos: [] });
  });

  it('inativo bloqueia', () => {
    const r = decideCatracaAcesso({ student: { student_status: 'inactive' }, config: cfgOff, todayYmd: TODAY });
    expect(r).toEqual({ bloquear: true, motivos: ['inativo'] });
  });

  it('inadimplente só bloqueia com block_overdue_access ligado', () => {
    const s = { ...ativo, overdue: true };
    expect(decideCatracaAcesso({ student: s, config: cfgOn, todayYmd: TODAY }).motivos).toEqual(['inadimplente']);
    expect(decideCatracaAcesso({ student: s, config: cfgOff, todayYmd: TODAY }).bloquear).toBe(false);
  });

  it('professor nunca é bloqueado por inadimplência, mas é bloqueado se desativado', () => {
    const prof = { ...ativo, overdue: true, profile_kind: 'professor' };
    expect(decideCatracaAcesso({ student: prof, config: cfgOn, todayYmd: TODAY })).toEqual({ bloquear: false, motivos: [] });
    const inativo = { ...prof, student_status: 'inactive' };
    expect(decideCatracaAcesso({ student: inativo, config: cfgOn, todayYmd: TODAY }).motivos).toEqual(['inativo']);
  });

  it('congelado bloqueia entre o início e o dia do retorno (exclusivo)', () => {
    const base = { ...ativo, freeze_status: 'active', freeze_start: '2026-12-01', freeze_end: '2026-12-10' };
    expect(isStudentFrozenOn(base, '2026-12-08')).toBe(true);
    expect(isStudentFrozenOn(base, '2026-12-10')).toBe(false); // dia do retorno
    expect(isStudentFrozenOn(base, '2026-11-30')).toBe(false); // agendado
    expect(isStudentFrozenOn({ ...base, freeze_end: '' }, '2027-06-01')).toBe(true); // indeterminado
    expect(isStudentFrozenOn({ ...base, freeze_status: null }, '2026-12-08')).toBe(false);
  });

  it('junta os motivos', () => {
    const s = { student_status: 'inactive', overdue: true, freeze_status: 'active', freeze_start: '2026-12-01' };
    expect(decideCatracaAcesso({ student: s, config: cfgOn, todayYmd: TODAY }).motivos).toEqual([
      'inativo',
      'congelado',
      'inadimplente',
    ]);
  });
});

describe('syncCatracaAcessoAluno', () => {
  let store;
  let deps;
  const academyDoc = (controlid) => ({ settings: JSON.stringify({ controlid: { enabled: true, ...controlid } }) });

  beforeEach(async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    store = memoryStore();
    deps = { store, commands: createCatracaCommandService(store) };
    await store.createCatraca({ academy_id: 'a1', device_id: '1', nome: 'A', status: 'ativa' });
    await store.createCatraca({ academy_id: 'a1', device_id: '2', nome: 'B', status: 'ativa' });
    await store.createCatraca({ academy_id: 'a1', device_id: '3', nome: 'C', status: 'pendente' });
    await store.createCatraca({ academy_id: 'a2', device_id: '4', nome: 'Outra', status: 'ativa' });
  });

  const run = (studentDoc, controlid = { modo: 'push', block_overdue_access: true }) =>
    syncCatracaAcessoAluno({ academyId: 'a1', academyDoc: academyDoc(controlid), studentDoc, deps, todayYmd: TODAY });

  it('modo relay (padrão) não enfileira nada', async () => {
    const out = await run({ $id: 's1', controlid_user_id: 10, student_status: 'inactive' }, {});
    expect(out.action).toBe('skipped_modo');
    expect(store.comandos).toHaveLength(0);
  });

  it('aluno sem usuário na catraca é ignorado', async () => {
    const out = await run({ $id: 's1', student_status: 'inactive' });
    expect(out.action).toBe('skipped_sem_usuario_catraca');
  });

  it('inadimplente: bloqueio por end_time em todas as catracas ativas da academia', async () => {
    const out = await run({ $id: 's1', controlid_user_id: 10, overdue: true });
    expect(out).toMatchObject({ action: 'bloquear', motivos: ['inadimplente'], catracas: 2 });
    expect(store.comandos).toHaveLength(2);
    expect(store.comandos.every((c) => c.endpoint === 'modify_objects' && c.academy_id === 'a1')).toBe(true);
    expect(JSON.parse(store.comandos[0].body).values.end_time).toBeGreaterThan(0);
  });

  it('em dia: desbloqueio; chamada repetida não duplica a fila', async () => {
    await run({ $id: 's1', controlid_user_id: 10, overdue: false });
    await run({ $id: 's1', controlid_user_id: 10, overdue: false });
    expect(store.comandos).toHaveLength(2);
    expect(JSON.parse(store.comandos[0].body).values.end_time).toBe(0);
  });

  it('método user_groups usa o push_group_id da academia', async () => {
    await run(
      { $id: 's1', controlid_user_id: 10, student_status: 'inactive' },
      { modo: 'push', push_bloqueio_metodo: 'user_groups', push_group_id: 4 }
    );
    expect(store.comandos[0]).toMatchObject({ endpoint: 'destroy_objects' });
    expect(JSON.parse(store.comandos[0].body).where.user_groups).toEqual({ user_id: 10, group_id: 4 });
  });
});
