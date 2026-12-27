import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ReportsRecuperacaoPanel from '../components/reports/ReportsRecuperacaoPanel.jsx';
import { buildRecoveryReport, redactRecoveryContacts } from '../../lib/recoveryReport.js';
import { normalizeReportTabParam } from '../lib/reportsPageConfig.js';

vi.mock('../lib/recoveryReportApi.js', () => ({
  fetchRecoveryReport: vi.fn(),
}));

import { fetchRecoveryReport } from '../lib/recoveryReportApi.js';

function sample() {
  return buildRecoveryReport({
    todayYmd: '2026-12-27',
    leads: [
      { $id: 'a', name: 'Aluna Fictícia', type: 'Criança', responsavel: 'Mãe Fictícia', phone: '37955550000', status: 'Compareceu', attended_at: '2026-11-01' },
      { $id: 'b', name: 'Irmã Fictícia', type: 'Criança', responsavel: 'Mãe Fictícia', phone: '37955550000', status: 'Compareceu', attended_at: '2026-11-02' },
      { $id: 'c', name: 'Lead Fictício', phone: '37911110000', status: 'Não Compareceu', missed_at: '2026-10-01', lostReason: 'Preço' },
    ],
    students: [
      { $id: 's', name: 'Ex Aluna Fictícia', phone: '37922220000', student_status: 'inactive', exit_date: '2026-09-01', exit_reason: 'Mudou de cidade' },
    ],
  });
}

function renderPanel() {
  return render(
    <MemoryRouter>
      <ReportsRecuperacaoPanel academyId="acad1" />
    </MemoryRouter>
  );
}

describe('ReportsRecuperacaoPanel', () => {
  beforeEach(() => {
    fetchRecoveryReport.mockReset();
  });

  it('mostra totais, motivos e uma linha por pessoa com grupo de telefone', async () => {
    fetchRecoveryReport.mockResolvedValue({ ok: true, contactsRedacted: false, ...sample() });
    renderPanel();
    expect(await screen.findByText('Contatos (4 pessoas · 3 números)')).toBeTruthy();
    expect(screen.getByText('Números para contatar')).toBeTruthy();
    const alice = screen.getByRole('link', { name: 'Aluna Fictícia' });
    const valentina = screen.getByRole('link', { name: 'Irmã Fictícia' });
    expect(alice.getAttribute('href')).toBe('/lead/a');
    const aliceRow = alice.closest('tr');
    const valentinaRow = valentina.closest('tr');
    expect(within(aliceRow).getByText('T001')).toBeTruthy();
    expect(within(valentinaRow).getByText('T001')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ex Aluna Fictícia' }).getAttribute('href')).toBe('/student/s');
  });

  it('filtra por motivo ao clicar no quadro de motivos', async () => {
    fetchRecoveryReport.mockResolvedValue({ ok: true, contactsRedacted: false, ...sample() });
    renderPanel();
    await screen.findByText('Contatos (4 pessoas · 3 números)');
    fireEvent.click(screen.getByRole('button', { name: 'mudança' }));
    expect(screen.getByText('Contatos (1 pessoas · 1 números)')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Aluna Fictícia' })).toBeNull();
  });

  it('sem permissão de contato: esconde telefone e bloqueia exportação', async () => {
    fetchRecoveryReport.mockResolvedValue({ ok: true, ...redactRecoveryContacts(sample()) });
    renderPanel();
    await screen.findByText('Telefones e responsáveis aparecem só para o dono da academia.');
    expect(screen.getByRole('button', { name: /Exportar CSV/ }).disabled).toBe(true);
    expect(screen.queryByText('(37) 95555-0000')).toBeNull();
  });
});

describe('aba recuperacao', () => {
  it('aceita o slug com e sem acento', () => {
    expect(normalizeReportTabParam('recuperacao')).toBe('recuperacao');
    expect(normalizeReportTabParam('recuperação')).toBe('recuperacao');
  });
});
