/** Conferência de estoque: `last_checked` é ISO (atual) ou YYYY-MM-DD (legado). */
function parseCheckedAt(value) {
  const s = String(value || '').trim();
  if (!s) return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function isCheckedToday(lastChecked, now = new Date()) {
  const d = parseCheckedAt(lastChecked);
  return Boolean(d) && d.toDateString() === now.toDateString();
}

export function lastCheckedLabel(lastChecked, now = new Date()) {
  const d = parseCheckedAt(lastChecked);
  if (!d) return 'Nunca conferido';
  if (isCheckedToday(lastChecked, now)) return 'Conferido hoje';
  return `Última conferência: ${d.toLocaleDateString('pt-BR')}`;
}

/** Quantos itens (tamanhos) já foram conferidos hoje. */
export function countCheckedToday(variants, now = new Date()) {
  const list = (variants || []).filter((v) => v?.id);
  return { checked: list.filter((v) => isCheckedToday(v.last_checked, now)).length, total: list.length };
}
