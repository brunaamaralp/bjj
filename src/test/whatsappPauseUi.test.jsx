import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, renderHook, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const m = vi.hoisted(() => ({ save: vi.fn(), fetch: vi.fn(), outbound: vi.fn() }));
vi.mock('../lib/academySettingsApi.js', () => ({ saveAcademySettingsApi: (...a) => m.save(...a) }));
vi.mock('../lib/billingBlockedFetch', () => ({ fetchWithBillingGuard: (...a) => m.fetch(...a) }));
vi.mock('../lib/outboundWhatsappTemplate', () => ({ sendWhatsappTemplateOutbound: (...a) => m.outbound(...a) }));

import { useLeadStore } from '../store/useLeadStore';
import WhatsAppPauseControl from '../components/academy/WhatsAppPauseControl.jsx';
import { useZapsterWhatsAppConnection } from '../hooks/useZapsterWhatsAppConnection';
import { triggerImmediateAutomation } from '../lib/triggerImmediateAutomation.js';

const setPaused = (v) => act(() => useLeadStore.getState().setModules({ whatsappPaused: v }));

beforeEach(() => {
  vi.clearAllMocks();
  m.save.mockResolvedValue({ sucesso: true });
  m.fetch.mockResolvedValue({ blocked: true });
  useLeadStore.setState({ academyId: 'a1' });
  setPaused(false);
});

describe('modo WhatsApp pausado — telas', () => {
  it('dono pausa e reativa com confirmação', async () => {
    render(<MemoryRouter><WhatsAppPauseControl academyId="a1" isOwner /></MemoryRouter>);
    fireEvent.click(screen.getByText('Pausar WhatsApp no sistema'));
    expect(m.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Pausar'));
    await waitFor(() => expect(m.save).toHaveBeenCalledWith('a1', { whatsapp_paused: true }));
    fireEvent.click(await screen.findByText('Reativar WhatsApp'));
    fireEvent.click(screen.getByText('Reativar'));
    await waitFor(() => expect(m.save).toHaveBeenLastCalledWith('a1', { whatsapp_paused: false }));
  });

  it('pausado não consulta a Zapster; ao reativar, volta a consultar', async () => {
    setPaused(true);
    const { result } = renderHook(() => useZapsterWhatsAppConnection('a1', {}));
    await act(async () => { await result.current.fetchWaInfo(); });
    expect(m.fetch).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ waPaused: true, waStatusChecked: true, waConnected: false, waStatus: 'offline' });
    setPaused(false);
    await waitFor(() => expect(m.fetch).toHaveBeenCalled());
  });

  it('automação imediata não dispara enquanto pausado', async () => {
    setPaused(true);
    const out = await triggerImmediateAutomation('converted', {
      lead: { phone: '11999999999' },
      academyRaw: { converted: { active: true, templateKey: 'confirm', delayMinutes: 0 } },
    });
    expect(out).toMatchObject({ status: 'skipped', reason: 'whatsapp_paused' });
    expect(m.outbound).not.toHaveBeenCalled();
  });
});
