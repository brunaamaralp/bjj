/**
 * Pausa geral do WhatsApp por academia (cliente + servidor).
 *
 * Fica em `academies.modules` (JSON já existente, sem atributo novo no Appwrite):
 * - `whatsappPaused`: true enquanto pausado
 * - `whatsappResumedAt`: ISO da última reativação; automações vencidas antes disso são descartadas
 */
export const WHATSAPP_PAUSED_REASON = 'whatsapp_paused';
export const WHATSAPP_PAUSED_MESSAGE =
  'O WhatsApp está pausado no sistema. Reative em Integrações → WhatsApp para usar esta função.';

function parseModules(raw) {
  try {
    const p = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return p && typeof p === 'object' && !Array.isArray(p) ? p : {};
  } catch {
    return {};
  }
}

export function isWhatsappPaused(academyDoc) {
  return parseModules(academyDoc?.modules).whatsappPaused === true;
}

/** Envio que venceu durante a pausa (ou antes da reativação): não deve sair atrasado. */
export function shouldDiscardForWhatsappPause(academyDoc, sendAtMs) {
  const mods = parseModules(academyDoc?.modules);
  if (mods.whatsappPaused === true) return true;
  const resumedMs = new Date(mods.whatsappResumedAt || '').getTime();
  return Number.isFinite(resumedMs) && sendAtMs <= resumedMs;
}

/**
 * Monta o próximo `modules`. As chaves da pausa vêm sempre do documento atual:
 * só `paused` (boolean explícito) as altera, para outra tela não religar o WhatsApp sem querer.
 */
export function mergeWhatsappPauseIntoModules(currentRaw, nextRaw, paused, nowIso = new Date().toISOString()) {
  const current = parseModules(currentRaw);
  const next = { ...(nextRaw === undefined ? current : parseModules(nextRaw)) };
  delete next.whatsappPaused;
  delete next.whatsappResumedAt;
  if (current.whatsappPaused === true) next.whatsappPaused = true;
  if (current.whatsappResumedAt) next.whatsappResumedAt = current.whatsappResumedAt;

  if (paused === true) {
    next.whatsappPaused = true;
  } else if (paused === false && current.whatsappPaused === true) {
    delete next.whatsappPaused;
    next.whatsappResumedAt = nowIso;
  }
  return next;
}
