import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('../lib/appwrite.js', () => ({ createSessionJwt: vi.fn().mockResolvedValue('jwt') }));
vi.mock('../store/useLeadStore.js', () => ({
  useLeadStore: { getState: () => ({ academyId: 'a1' }) },
}));

import InventoryBalanceView from '../components/inventory/InventoryBalanceView.jsx';
import { useInventoryStore } from '../store/useInventoryStore.js';

const today = new Date().toISOString();
const v = (id, size, last_checked = '') => ({
  id, size, last_checked, current_quantity: 2, minimum_level: 0, status: 'ok',
});

describe('check de conferência', () => {
  it('um clique no produto marca todos os tamanhos, sem modal', () => {
    const onToggleCheck = vi.fn();
    const variants = [v('v1', 'M', today), v('v2', 'G')];
    render(
      <InventoryBalanceView
        catalogParents={[{ id: 'p1', nome: 'Kimono', categoria: 'X', variants, hasVariants: true, total_quantity: 4, status: 'ok' }]}
        items={variants}
        onToggleCheck={onToggleCheck}
        onRegisterEntry={() => {}}
        onRefresh={() => {}}
      />
    );
    expect(screen.getByText('1 de 2 conferidos hoje')).toBeTruthy();
    const box = screen.getAllByRole('checkbox', { name: 'Conferido: Kimono' })[0];
    expect(box.getAttribute('aria-checked')).toBe('mixed');
    fireEvent.click(box);
    expect(onToggleCheck).toHaveBeenCalledWith(variants, true);
  });
});

describe('useInventoryStore.checkItem', () => {
  beforeEach(() => useInventoryStore.setState({ items: [v('v1', 'M')], error: null, loading: false }));

  it('marca na hora e mantém após sucesso', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ sucesso: true }) });
    const p = useInventoryStore.getState().checkItem('v1');
    expect(useInventoryStore.getState().items[0].last_checked).not.toBe('');
    expect(useInventoryStore.getState().loading).toBe(false);
    expect(await p).toBeTruthy();
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toMatchObject({ action: 'check', checked: true });
  });

  it('desfaz a marcação se o servidor falhar', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    expect(await useInventoryStore.getState().checkItem('v1')).toBeNull();
    expect(useInventoryStore.getState().items[0].last_checked).toBe('');
  });
});
