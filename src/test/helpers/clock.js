import { afterEach, beforeEach, vi } from 'vitest';

/**
 * Fixa "agora" durante o describe atual, para regras que dependem da data de hoje
 * (janelas de N meses, vencimentos, "atrasado há X dias").
 * Só o Date é simulado: setTimeout/setInterval continuam reais.
 *
 * @param {string} isoWithOffset ex.: '2026-06-15T12:00:00-03:00' (sempre com offset)
 */
export function useFixedDate(isoWithOffset) {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(isoWithOffset));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}
