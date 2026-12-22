/**
 * Avalia expressões cron de 5 campos (minuto hora dia mês dia-da-semana), UTC.
 * Suporta: *, números, listas (1,2), intervalos (1-5) e passos (*\/15, 0-30/5).
 */
function fieldMatches(field, value, min, max) {
  return String(field)
    .split(',')
    .some((part) => {
      const [rangePart, stepPart] = part.split('/');
      const step = stepPart ? Number(stepPart) : 1;
      let lo;
      let hi;
      if (rangePart === '*') {
        lo = min;
        hi = max;
      } else if (rangePart.includes('-')) {
        [lo, hi] = rangePart.split('-').map(Number);
      } else {
        lo = Number(rangePart);
        hi = stepPart ? max : lo;
      }
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(step > 0)) return false;
      return value >= lo && value <= hi && (value - lo) % step === 0;
    });
}

/** @param {string} expr @param {Date} date */
export function cronMatches(expr, date) {
  const f = String(expr).trim().split(/\s+/);
  if (f.length !== 5) return false;
  const dow = date.getUTCDay();
  const domOk = fieldMatches(f[2], date.getUTCDate(), 1, 31);
  const dowOk = fieldMatches(f[4], dow, 0, 7) || (dow === 0 && fieldMatches(f[4], 7, 0, 7));
  // Regra do cron: se dia-do-mês e dia-da-semana estão restritos, basta um casar.
  const dayOk = f[2] !== '*' && f[4] !== '*' ? domOk || dowOk : domOk && dowOk;
  return (
    fieldMatches(f[0], date.getUTCMinutes(), 0, 59) &&
    fieldMatches(f[1], date.getUTCHours(), 0, 23) &&
    fieldMatches(f[3], date.getUTCMonth() + 1, 1, 12) &&
    dayOk
  );
}

/**
 * Crons do vercel.json que caem na janela de 15 min que começa em `date`.
 * @param {{ crons?: Array<{path: string, schedule: string}> }} vercelConfig
 */
export function dueCrons(vercelConfig, date, windowMinutes = 15) {
  const start = new Date(date);
  start.setUTCSeconds(0, 0);
  start.setUTCMinutes(Math.floor(start.getUTCMinutes() / windowMinutes) * windowMinutes);
  const due = [];
  for (const c of vercelConfig?.crons || []) {
    for (let i = 0; i < windowMinutes; i += 1) {
      const t = new Date(start.getTime() + i * 60000);
      if (cronMatches(c.schedule, t)) {
        due.push(c);
        break;
      }
    }
  }
  return due;
}
