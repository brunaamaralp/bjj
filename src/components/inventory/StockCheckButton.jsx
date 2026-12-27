import React from 'react';
import { Check } from 'lucide-react';
import { countCheckedToday, lastCheckedLabel } from '../../lib/stockCheck.js';

/** Check de conferência em um toque. Com vários tamanhos, marca ou desmarca todos. */
export default function StockCheckButton({ variants, label, pendingIds, onToggle }) {
  const { checked, total } = countCheckedToday(variants);
  const done = total > 0 && checked === total;
  const partial = checked > 0 && !done;
  const busy = variants.some((v) => pendingIds?.has(v.id));
  const title =
    total === 1
      ? lastCheckedLabel(variants[0].last_checked)
      : `${checked} de ${total} tamanhos conferidos hoje`;

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={partial ? 'mixed' : done}
      aria-label={`Conferido: ${label}`}
      title={title}
      className={`inventory-check-btn${done ? ' inventory-check-btn--done' : ''}${partial ? ' inventory-check-btn--partial' : ''}`}
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(variants, !done);
      }}
    >
      {partial ? `${checked}/${total}` : <Check size={16} strokeWidth={3} aria-hidden />}
    </button>
  );
}
