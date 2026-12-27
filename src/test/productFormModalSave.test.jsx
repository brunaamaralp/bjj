import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ProductFormModal from '../components/products/ProductFormModal.jsx';

const variant = (id, size, extra = {}) => ({
  id,
  size,
  color: '',
  minimum_level: 0,
  current_quantity: 0,
  is_active: true,
  lifecycle: 'ativo',
  ...extra,
});

function setup({ variants = [variant('v1', 'M')], initialStep = 1, onSave } = {}) {
  const product = {
    id: 'p1',
    nome: 'Kimono',
    categoria: 'Vestuário',
    sale_price: 100,
    type: 'sale',
    variants,
  };
  const save = onSave || vi.fn().mockResolvedValue({ ok: true, saved: 1, errors: [] });
  const onClose = vi.fn();
  render(
    <ProductFormModal
      open
      onClose={onClose}
      product={product}
      catalogProduct={product}
      initialStep={initialStep}
      categories={['Vestuário']}
      mode="edit"
      catalogMode="parent_variant"
      loading={false}
      onSave={save}
    />
  );
  return { save, onClose };
}

const btn = (name) => screen.getByRole('button', { name });

describe('ProductFormModal — salvar na edição', () => {
  it('após salvar o produto, o passo de tamanhos pode ser concluído sem alterações', async () => {
    const { save, onClose } = setup();
    fireEvent.change(screen.getByDisplayValue('Kimono'), { target: { value: 'Kimono A1' } });
    fireEvent.click(btn('Salvar e ir para tamanhos'));
    const done = await screen.findByRole('button', { name: 'Concluir' });
    await waitFor(() => expect(done.disabled).toBe(false));
    fireEvent.click(done);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].nome).toBe('Kimono A1');
  });

  it('mostra "Salvando…" e ignora clique repetido enquanto salva', async () => {
    let resolve;
    const onSave = vi.fn(() => new Promise((r) => { resolve = r; }));
    setup({ onSave });
    fireEvent.click(btn('Salvar e ir para tamanhos'));
    const busy = btn('Salvando…');
    expect(busy.disabled).toBe(true);
    fireEvent.click(busy);
    expect(onSave).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ ok: false }));
    expect(btn('Salvar e ir para tamanhos').disabled).toBe(false);
  });

  it('duplicata antiga não impede salvar outra alteração', async () => {
    const { save } = setup({ initialStep: 2, variants: [variant('v1', 'M'), variant('v2', 'M')] });
    fireEvent.click(document.querySelector('.product-variant-card__identity-toggle'));
    fireEvent.change(screen.getByDisplayValue('0'), { target: { value: '5' } });
    fireEvent.click(btn('Salvar alterações'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0][0].variants).toMatchObject([{ id: 'v1', minimum_level: 5 }]);
  });

  it('não reenvia como novo um tamanho já criado em salvamento parcial', async () => {
    const onSave = vi.fn().mockResolvedValue({
      ok: true,
      saved: 1,
      errors: [{ variant_id: 'v1', label: 'M', message: 'falhou' }],
      product: { variants: [variant('v1', 'M'), variant('v9', 'G')] },
    });
    setup({ initialStep: 2, onSave });
    fireEvent.click(document.querySelector('.product-variant-card__identity-toggle'));
    fireEvent.change(screen.getByDisplayValue('0'), { target: { value: '5' } });
    fireEvent.click(btn('Adicionar tamanho'));
    fireEvent.change(screen.getByLabelText('Tamanho'), { target: { value: 'G' } });
    fireEvent.click(btn('Salvar alterações'));
    await screen.findByText('falhou');
    await waitFor(() => expect(btn('Salvar alterações').disabled).toBe(false));
    fireEvent.click(btn('Salvar alterações'));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave.mock.calls[1][0].variants.map((v) => v.id)).toEqual(['v1']);
  });
});
