import React from 'react';
import { Link } from 'react-router-dom';
import { useLeadStore } from '../../store/useLeadStore';
import { INTEGRACOES_WHATSAPP_PATH } from '../../lib/integracoesRoutes.js';
import StatusBanner from './StatusBanner.jsx';

/** Aviso da pausa geral do WhatsApp; não aparece quando está ativo. */
export default function WhatsAppPausedBanner({ message, className = '' }) {
  const paused = useLeadStore((s) => s.modules?.whatsappPaused === true);
  if (!paused) return null;
  return (
    <StatusBanner variant="info" className={className}>
      <span>
        <strong>WhatsApp pausado.</strong> {message}{' '}
        <Link to={INTEGRACOES_WHATSAPP_PATH} className="edit-link">
          Abrir Integrações
        </Link>
      </span>
    </StatusBanner>
  );
}
