import { createSessionJwt } from './appwrite.js';
import { useLeadStore } from '../store/useLeadStore.js';
import { authedFetch } from './authInterceptor.js';

/**
 * Lista de recuperação (GET /api/reports/recovery).
 * @param {{ academyId?: string, year?: number|string }} [params]
 */
export async function fetchRecoveryReport(params = {}) {
  const jwt = await createSessionJwt();
  if (!jwt) throw new Error('session_required');

  const aid = String(params.academyId || useLeadStore.getState().academyId || '').trim();
  if (!aid) throw new Error('academy_required');

  const qs = new URLSearchParams();
  if (params.year) qs.set('year', String(params.year));

  const res = await authedFetch(`/api/reports/recovery${qs.toString() ? `?${qs}` : ''}`, {
    headers: { Authorization: `Bearer ${jwt}`, 'x-academy-id': aid },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.erro || data.error || `error_${res.status}`);
  }
  return data;
}
