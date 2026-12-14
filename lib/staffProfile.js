/**
 * Domínio puro — tipo de perfil em `students` (aluno × professor).
 *
 * Professores usam o mesmo documento/perfil do aluno para vendas, presença e catraca.
 * Documento sem `profile_kind` (legado) é sempre aluno.
 */
import { normalizeStaffRosterRole } from './staffRoster.js';

export const PROFILE_KIND_STUDENT = 'aluno';
export const PROFILE_KIND_STAFF = 'professor';

/**
 * @param {unknown} raw
 * @returns {'aluno' | 'professor'}
 */
export function normalizeProfileKind(raw) {
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  if (s === PROFILE_KIND_STAFF || s === 'professora' || s === 'staff') return PROFILE_KIND_STAFF;
  return PROFILE_KIND_STUDENT;
}

/**
 * Aceita documento Appwrite (`profile_kind`) ou objeto mapeado (`profileKind`).
 * @param {object | null | undefined} person
 */
export function isStaffProfile(person) {
  if (!person || typeof person !== 'object') return false;
  return normalizeProfileKind(person.profile_kind ?? person.profileKind) === PROFILE_KIND_STAFF;
}

/**
 * @template T
 * @param {T[] | null | undefined} list
 * @returns {T[]}
 */
export function excludeStaffProfiles(list) {
  return (list || []).filter((p) => !isStaffProfile(p));
}

/**
 * @param {unknown} raw
 * @returns {'' | 'professor' | 'instructor'}
 */
export function normalizeStaffProfileRole(raw) {
  return normalizeStaffRosterRole(raw);
}
