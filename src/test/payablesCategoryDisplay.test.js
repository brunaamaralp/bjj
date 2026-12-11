import { describe, it, expect } from 'vitest';
import { formatPayableCategoryLabel, payableCategoryFilterOptions } from '../lib/payablesCategoryDisplay.js';
import { getCategoryOptionsByNature } from '../lib/financeCategories.js';

const accounts = [
  { code: '6.2.5', name: 'Energia elétrica', type: 'despesa', dreGrupo: 'Despesas Operacionais', isActive: true },
  { code: '6.2.6', name: 'Água', type: 'despesa', dreGrupo: 'Despesas Operacionais', isActive: true },
];

describe('payablesCategoryDisplay', () => {
  it('resolve acct:CODE para label do plano', () => {
    expect(formatPayableCategoryLabel('acct:6.2.5', accounts)).toMatch(/Energia/i);
  });

  it('filtro lista as mesmas opções de saída dos lançamentos', () => {
    // 6.2.99 não pertence a nenhuma categoria fixa: entra como conta própria.
    const customAccounts = [
      { code: '6.2.99', name: 'Energia elétrica', type: 'despesa', dreGrupo: 'Despesas Operacionais', isActive: true },
    ];
    const groups = getCategoryOptionsByNature('out', customAccounts);
    const filter = payableCategoryFilterOptions(groups);
    const values = filter.map((o) => o.value);
    expect(values).toContain('acct:6.2.99');
    expect(values).toContain('Outras despesas');
  });

  it('conta reservada por categoria fixa não aparece duplicada no filtro', () => {
    // No plano padrão 6.2.5 é "Transporte e combustível" (categoria fixa), mesmo se a
    // academia renomear a conta: só a categoria fixa aparece.
    const renamed = [
      { code: '6.2.5', name: 'Combustível da van', type: 'despesa', dreGrupo: 'Despesas Operacionais', isActive: true },
    ];
    const filter = payableCategoryFilterOptions(getCategoryOptionsByNature('out', renamed));
    const values = filter.map((o) => o.value);
    expect(values).not.toContain('acct:6.2.5');
    expect(values.filter((v) => v === 'Transporte e combustível')).toHaveLength(1);
    expect(filter.map((o) => o.label)).not.toContain('Combustível da van');
  });
});
