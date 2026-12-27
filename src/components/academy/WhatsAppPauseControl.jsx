import React, { useState } from 'react';
import { useLeadStore } from '../../store/useLeadStore';
import { useToast } from '../../hooks/useToast';
import { saveAcademySettingsApi } from '../../lib/academySettingsApi.js';
import { invalidateAcademyDocumentCache } from '../../lib/getAcademyDocument.js';
import ConfirmDialog from '../shared/ConfirmDialog.jsx';
import StatusBanner from '../shared/StatusBanner.jsx';

/** Pausa geral do WhatsApp: funciona mesmo sem token da Zapster configurado. */
export default function WhatsAppPauseControl({ academyId, isOwner }) {
  const toast = useToast();
  const paused = useLeadStore((s) => s.modules?.whatsappPaused === true);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const next = !paused;
    setSaving(true);
    try {
      await saveAcademySettingsApi(academyId, { whatsapp_paused: next });
      invalidateAcademyDocumentCache(academyId);
      if (String(useLeadStore.getState().academyId || '') === String(academyId)) {
        useLeadStore.getState().setModules({ whatsappPaused: next });
      }
      setConfirmOpen(false);
      toast.success(next ? 'WhatsApp pausado.' : 'WhatsApp reativado.');
    } catch (e) {
      toast.error(e, 'save');
    } finally {
      setSaving(false);
    }
  };

  if (!paused && !isOwner) return null;

  return (
    <>
      {paused ? (
        <StatusBanner variant="info">
          <strong>WhatsApp pausado no sistema.</strong>
          <p style={{ margin: '6px 0 0', lineHeight: 1.5 }}>
            Automações, cobranças, avisos e assistente não enviam nada. O histórico de conversas continua disponível.
          </p>
          {isOwner ? (
            <button
              type="button"
              className="btn btn-primary"
              style={{ marginTop: 12 }}
              onClick={() => setConfirmOpen(true)}
              disabled={saving}
            >
              Reativar WhatsApp
            </button>
          ) : null}
        </StatusBanner>
      ) : (
        <div style={{ marginTop: 16 }}>
          <button type="button" className="btn btn-outline" onClick={() => setConfirmOpen(true)} disabled={saving}>
            Pausar WhatsApp no sistema
          </button>
          <p className="text-small text-muted" style={{ margin: '6px 0 0', lineHeight: 1.5 }}>
            Para de enviar automações, cobranças, avisos e respostas do assistente. Você reativa quando quiser.
          </p>
        </div>
      )}
      <ConfirmDialog
        open={confirmOpen}
        title={paused ? 'Reativar o WhatsApp?' : 'Pausar o WhatsApp?'}
        description={
          paused
            ? 'Os gatilhos e lembretes que estavam ligados voltam a enviar. O que venceu durante a pausa não é enviado.'
            : 'Nenhuma mensagem automática sai até você reativar. O número não é desconectado, e mensagens já agendadas em uma conversa ainda podem sair.'
        }
        confirmLabel={paused ? 'Reativar' : 'Pausar'}
        confirmVariant="primary"
        loading={saving}
        onConfirm={() => void save()}
        onClose={() => setConfirmOpen(false)}
      />
    </>
  );
}
