/**
 * Regra de acesso do aluno na catraca (modo Push). Função pura, sem I/O.
 *
 * Bloquear quando QUALQUER condição valer:
 *  - inativo:      student_status = inactive
 *  - congelado:    freeze_status = active, freeze_start <= hoje < freeze_end (freeze_end = dia do retorno,
 *                  mesmo critério do cron de plan-freeze; vazio = indeterminado)
 *  - inadimplente: overdue = true e a academia tem block_overdue_access ligado
 *                  (nunca vale para professor: profile_kind = professor)
 * Desbloquear quando nenhuma valer.
 */

import { isStaffProfile } from './staffProfile.js';

function ymd(raw) {
  const s = String(raw || '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

export function isStudentFrozenOn(student, todayYmd) {
  if (String(student?.freeze_status || '').trim() !== 'active') return false;
  const start = ymd(student?.freeze_start);
  const end = ymd(student?.freeze_end);
  if (start && start > todayYmd) return false; // trancamento agendado, ainda não começou
  if (end && end <= todayYmd) return false; // dia do retorno ou depois (cron ainda não limpou)
  return true;
}

/**
 * @param {{ student: object, config: { block_overdue_access?: boolean }, todayYmd: string }} p
 * @returns {{ bloquear: boolean, motivos: string[] }}
 */
export function decideCatracaAcesso({ student, config, todayYmd }) {
  const motivos = [];
  if (String(student?.student_status || '').trim().toLowerCase() === 'inactive') motivos.push('inativo');
  if (isStudentFrozenOn(student, todayYmd)) motivos.push('congelado');
  if (config?.block_overdue_access === true && student?.overdue === true && !isStaffProfile(student)) {
    motivos.push('inadimplente');
  }
  return { bloquear: motivos.length > 0, motivos };
}
