import React from 'react';
import { freezeQuotaSummary } from '../../lib/planFreeze.js';

/**
 * Contador de dias de trancamento no ciclo do plano. Só informa — não bloqueia.
 */
export default function FreezeQuotaCounter({ student, financeConfig = null, className = '' }) {
  if (!student) return null;
  const { used, max, exceeded, excess } = freezeQuotaSummary(student, new Date(), financeConfig);
  const tone = exceeded ? 'over' : used > 0 ? 'used' : 'none';
  return (
    <div className={`freeze-quota-counter freeze-quota-counter--${tone} ${className}`.trim()}>
      <span>
        Trancamento neste ciclo: <strong>{used}</strong> de {max} dias
      </span>
      {exceeded ? (
        <span className="freeze-quota-counter__warn">
          {excess > 0 ? `Limite excedido em ${excess} dia${excess === 1 ? '' : 's'}` : 'Limite atingido'}
        </span>
      ) : null}
    </div>
  );
}
