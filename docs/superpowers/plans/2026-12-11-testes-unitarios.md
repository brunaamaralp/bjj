# Testes unitários — estabilização e regras de negócio — Plano de implementação

**Objetivo:** zerar as falhas da suíte atual, reorganizar os testes num padrão único e cobrir as regras de negócio de Financeiro, CRM, Vendas/estoque e Alunos/matrícula, sendo cada regra validada pela dona do produto antes de virar teste.

**Entrega:** um único PR para `main`, com um commit por fase (para dar para revisar por partes).

**Stack:** Vitest 4 + Testing Library (já instalados). Appwrite, Zapster e Claude ficam sempre simulados (mock). Nenhum teste acessa serviço real.

**Status:** Fase 3 (Financeiro) iniciada: lote 1 do catálogo (Mensalidades, 23 regras) aguardando validação em [docs/harness/regras-financeiro.md](../../harness/regras-financeiro.md). Fases 0 e 2 concluídas; Fase 1 concluída exceto o kit de mocks (item 4, junto com os primeiros testes de handler). Pendentes: R1 (P7) e o teste GBLP (P2). Suíte: 539 arquivos, 3.530 testes, 3.528 passam, 1 falha (R1), 1 pulado (GBLP).

---

## 1. Decisões registradas

| # | Tema | Decisão |
|---|---|---|
| 1 | Objetivo | Estabilizar a suíte atual primeiro (zerar falhas) |
| 2 | Áreas críticas | Financeiro, CRM, Vendas/estoque, Alunos e matrícula |
| 3 | Escopo de "unitário" | Lógica pura **e** handlers de API com Appwrite/Zapster/Claude simulados. Componentes React **não** entram nos testes novos (os existentes são corrigidos) |
| 4 | Teste × código divergentes | Triagem caso a caso; regra levada para validação. Expectativa: código certo, teste desatualizado |
| 5 | Fuso | `America/Sao_Paulo` |
| 6 | Critério de pronto | Regras de negócio cobertas, não percentual |
| 7 | Fonte das regras | Eu listo a partir do código + `docs/superpowers/specs` + `docs/flows`; a dona do produto valida |
| 8 | Regressões de produção | Nenhuma a incorporar |
| 9 | CI | Não configurar |
| 10 | Otimização para Windows | Fora do escopo |
| 11 | Organização | Corrigir **e** reorganizar os testes existentes |
| 12 | Bug encontrado por teste | Corrigir no mesmo PR |
| 13 | Entrega | PR único |
| 14 | Dados de teste | Dados reais. Forma de obtenção e anonimização pendentes (ver § 8, P2) |

---

## 2. Linha de base (medida em 2026-12-11, Linux, `npx vitest run`)

- 544 arquivos de teste, 3.525 testes: **3.497 passam, 26 falham (13 arquivos), 2 pulados**. Cerca de 2,5 min.
- Cobertura global de linhas: **34%**. O limiar de 61% do `test:ci` vale só para 13 arquivos listados no `vitest.config.js`.
- Testes espalhados em 6 lugares: `src/test` (436), `tests/unit` (51), `lib/server/__tests__` (29), `tests/integration` (4), 21 arquivos soltos ao lado do código (`lib/server/*.test.js`, `lib/billing/*.test.js`, `src/lib/*.test.js`) e `src/lib/__tests__` / `src/pages/__tests__` (1 cada).
- Dos 436 arquivos em `src/test`, 96 testam código de servidor (`lib/server`) e 37 testam `lib/` raiz.

---

## 3. Fase 0 — Triagem das 26 falhas

Rodado isoladamente e com `TZ=America/Sao_Paulo`, para separar o que é ambiente do que é regra.

### 3.1 Ambiente ou teste mal escrito (corrijo sem precisar de validação)

| Arquivo | Falhas | Causa | Correção |
|---|---|---|---|
| `lib/server/__tests__/studentPaymentMaterializeCore.test.js` | 5 | O teste define `VITE_APPWRITE_STUDENT_PAYMENTS_COL_ID` no `beforeEach`, mas o código lê a variável quando o módulo é carregado (antes). O código cai em `payments_not_configured`. Provavelmente passa na máquina que tem `.env` | Definir as variáveis de coleção no setup global (`src/test/mocks/env.js`), antes de qualquer import |
| `lib/server/__tests__/planFreezeProjectionServer.test.js` | 1 | Mesma causa (coleção de pagamentos) | Idem |
| `src/test/studentPaymentsHandler.test.js` | 2 | Mesma causa: o handler responde 400 `reference_month_required` porque a coleção está vazia | Idem |
| `lib/server/__tests__/pagbankManageHandler.test.js` | 1 | Mesma causa, com a coleção de lançamentos (`FINANCIAL_TX_COL`): o estorno do lançamento é pulado | Idem |
| `src/test/followupInboundFromLeads.test.js` | 1 | O código já usa São Paulo explicitamente. É o teste que monta a data no fuso da máquina (`new Date('2026-06-09T00:00:00')`) | Data com offset explícito (`-03:00`) + fuso fixo na config |
| `src/test/financeCategorySuggestion.test.js` | 6 | Depende do relógio: a sugestão usa só lançamentos dos últimos 6 meses, e as datas fixas de maio/2026 saíram da janela | Fixar a data do teste (`vi.setSystemTime`) |
| `src/test/cobrancaPanel.test.jsx` | 2 | O componente passou a usar `fetchCollectionQueueCached`, que o mock do teste não exporta | Atualizar o mock |

### 3.2 Regra de negócio — precisa da sua validação

| Id | Arquivo | O que o código faz hoje | O que o teste antigo espera | Minha leitura |
|---|---|---|---|---|
| **R1** | `financeForecastInflows.test.js` | Mensalidade parcial: o valor em aberto é **limitado ao preço atual do plano (com desconto)**. Cobrança de R$300, plano hoje a R$200, já pagou R$100 → **falta R$100** | Falta R$200 (300 − 100) | Teste desatualizado. O código tem a regra explícita "cobrança gerada com preço cheio não pode passar do desconto vigente do aluno" |
| **R2** | `financeTxDetailDrawer.test.jsx` | Lançamento liquidado aparece como **"Recebido"** (entrada) ou **"Pago"** (saída) | "Liquidado" | Teste desatualizado (texto da tela mudou) |
| **R3** | `useFinanceConfigState.test.js` (2) | A lista de planos **sempre inclui o plano embutido "Isento" (R$0)**, mesmo sem cadastro | Só os planos cadastrados | Teste desatualizado |
| **R4** | `payablesCategoryDisplay.test.js` | Contas do plano de contas que já pertencem a uma categoria fixa **não aparecem de novo** no filtro de contas a pagar. No plano padrão, 6.2.5 é "Transporte e combustível" (categoria fixa) | Conta 6.2.5 chamada "Energia elétrica" aparecendo no filtro | Teste desatualizado (dado de teste usa um código reservado) |
| **R5** | `payment.test.js` | Ao registrar mensalidade paga, cria o espelho no financeiro e marca o pagamento como sincronizado. Com o *writeback* desligado, **não** grava o ID do lançamento no pagamento | Nenhuma escrita no pagamento | Teste rígido demais. Ajustar para checar só que o ID não é gravado |
| **R6** | `salesPaymentBlock.test.jsx` (2) | **A tela de venda quebra** (erro de JavaScript) ao escolher cartão de crédito se a configuração financeira ainda não carregou. O estado inicial no store é `null` | Mostra o seletor de parcelas | **Provável bug no código.** Proposta: tratar configuração ausente em `resolveFeeReceiver.js` |

### 3.3 Testes pulados (2)

| Teste | Situação | Proposta |
|---|---|---|
| `tests/integration/financeClosingData.test.js` › "CASH_CLOSING_COL vazio → retorna null" | Corpo vazio (marcador) | Implementar |
| `tests/unit/finance/gblpCascadeJun2026.test.js` | Depende de um arquivo de dados reais e de um script (`scripts/snapshot-cascade-gblp.mjs`) que **não existem** no repositório | Depende de P2 (dados reais): recriar ou remover |

### 3.4 Decisões (2026-12-11)

| Id | Decisão | Feito |
|---|---|---|
| R1 | **Esperado: falta R$200** (código atual dá R$100). Conflita com a correção `c4bf41a` (teto pelo preço com desconto, para não marcar como parcial quem pagou o valor com desconto). Regra exata pendente: ver § 8, P7 | Pendente |
| R2 | Código certo: "Recebido" / "Pago" | Teste atualizado + caso de saída |
| R3 | Código certo: "Isento" sempre na lista | Testes atualizados (e asserção de `allowClientFallback: false` que estava escondida) |
| R4 | Código certo: não pode duplicar | Teste refeito com conta livre (6.2.99) + caso novo de conta reservada renomeada |
| R5 | Ajustar o teste | Teste checa "sincronizado" e ausência de `financial_tx_id` |
| R6 | Bug corrigido em `src/lib/resolveFeeReceiver.js` (config `null` → sem recebedor de taxa) | 3 testes novos em `resolveFeeReceiver.test.js` |
| — | Teste vazio de `CASH_CLOSING_COL` | Implementado (reimport isolado sem a variável) |

**Pronto quando:** `npx vitest run` com 0 falhas e 0 testes pulados sem justificativa.

---

## 4. Fase 1 — Infraestrutura de teste

1. **Fuso fixo:** `process.env.TZ = 'America/Sao_Paulo'` no topo do `vitest.config.js` (os workers herdam). *(Feito; a suíte inteira passa com o fuso novo.)*
2. **Variáveis de ambiente:** cada teste que depende de um ID de coleção lido no carregamento do módulo define a variável em `vi.hoisted`, antes dos imports. Centralizar no setup global foi descartado: os testes conferem IDs diferentes para a mesma coleção (`student_payments`, `payments-col`), e o valor do setup brigaria com eles. Confirmado na prática: com um `.env` contendo a coleção, as 9 falhas de ambiente passavam, ou seja, na máquina com `.env` elas não apareciam. *(Feito.)*
3. **Relógio:** helper `src/test/helpers/clock.js` (`useFixedDate`) para fixar a data em testes que dependem de "hoje". *(Feito; usado em `financeCategorySuggestion.test.js`.)*
4. **Kit de mocks:** hoje as peças estão espalhadas: `databases` simulado (`src/test/mocks/appwrite.js`), fábrica de documentos (`src/test/helpers/mockAppwrite.js`), resposta HTTP (`src/test/helpers/httpMock.js`), e vários testes recriam `mockRes()` e `databases` dentro do próprio arquivo. Juntar num kit único em `src/test/helpers/`, usado pelos testes novos de handler. Os testes antigos só migram para o kit quando forem tocados. *(Os helpers já estão todos em `src/test/helpers/` desde a Fase 2; o kit em si sai junto com os primeiros testes de handler da Fase 3.)*

**Pronto quando:** a suíte passa igual com e sem `.env`, e com qualquer `TZ` na máquina.

---

## 5. Fase 2 — Reorganização

**Convenção** (sua escolha na pergunta 11):

| Código testado | Onde fica o teste |
|---|---|
| `lib/server/**` | `lib/server/__tests__/` |
| `lib/*.js` (raiz, compartilhado) | `lib/__tests__/` |
| `lib/<pasta>/**` (ex.: `billing`, `receipts`, `contracts`) | `lib/<pasta>/__tests__/` |
| `src/**` (frontend: lib, store, hooks, componentes) | `src/test/` |

**Passos:**
1. Mapear cada arquivo pelo módulo que ele testa (o import principal). São cerca de 200 movimentações: `tests/unit`, `tests/integration`, os 96+37 de `src/test` que testam `lib/` e os arquivos soltos.
2. Mover com `git mv` (preserva o histórico) e reescrever os caminhos relativos de `import` e de `vi.mock` (`vi.mock` resolve relativo ao arquivo de teste).
3. Remover `tests/` e atualizar o `include` do `vitest.config.js`.
4. Atualizar o `HARNESS.md` com a convenção.

**Pronto quando:** o mesmo número de testes (3.525 + os corrigidos) roda e passa antes e depois da movimentação. Comparo a lista de nomes de teste dos dois relatórios JSON.

### 5.1 Resultado (2026-12-11)

- **209 arquivos movidos** com `git mv` (206 testes + 3 helpers); a pasta `tests/` deixou de existir. Mapa completo: [docs/harness/mapa-reorganizacao-testes.md](../../harness/mapa-reorganizacao-testes.md).
- **5 pares fundidos** (mesmo nome, só lógica pura): `financeiroOverview`, `bankReconciliationMatcher`, `bankReconciliationValidation`, `financeAccountCategories`, `financeTxAggregate`. Total de arquivos: 544 → 539.
- **3 pares mantidos separados** (um dos lados usa `vi.mock`, e juntar mudaria o comportamento): `zapsterWebhook` e `financeClosingData` ganharam a versão `.integration.test.js`; `conversationsStore.unread.test.js`.
- Caminhos relativos reescritos (`import`, `import()`, `vi.mock`, `vi.doMock`, `path.resolve`) a partir do local antigo de cada arquivo.
- **Verificação:** antes e depois, os mesmos 3.530 testes, com nomes e resultados idênticos (comparação dos dois relatórios JSON). Os limiares do `test:ci` continuam atendidos (linhas 75%, funções 84%, ramificações 61%).
- `vitest.config.js` só procura testes em `src/test/` e `lib/**/__tests__/` (inclui os `.test.ts` de `lib/contracts` e `lib/autentique`).
- Documentação viva atualizada (`HARNESS.md`, `docs/harness/`, `docs/flows/`, guias em `docs/`). Specs e planos datados ficaram como registro histórico, com o mapa para os caminhos antigos.

### 5.2 Achados durante a reorganização

**Mocks que nunca rodaram (corrigido):** 12 `vi.mock`/`vi.doMock` em 4 arquivos apontavam para caminhos inexistentes. O Vitest não reclama: o mock só não é aplicado, e o teste roda com o código real. A causa foi um arquivo movido no passado sem ajustar os caminhos. Corrigidos, e os testes continuam passando, agora isolados como foram pensados:
- `lib/server/__tests__/pagbankMirrorOriginId.test.js` (8 mocks de `src/lib/*`)
- `lib/server/__tests__/upsertStudentPaymentFromPagbank.test.js` (`studentOverdueSync`, `controlidOverdueAccess`)
- `src/test/profileInlineEdit.test.js` (`leadEvents`)
- `src/test/studentProfilePaymentFlow.test.jsx` (`CreateContractModal`, que virou `.tsx`)

**Testes de cópia:** 4 arquivos testam uma **cópia** da lógica escrita dentro do próprio teste, não o código de produção. Ficam verdes mesmo se a produção quebrar:

| Arquivo | Testes | Área | Destino |
|---|---|---|---|
| `src/test/newLead.test.js` | 16 (validação, deduplicação e payload de lead) | CRM, **no escopo** | As regras entram no catálogo do CRM; os testes passam a importar o código real |
| `src/test/inboxListGrouping.test.js` | espelha `Inbox.jsx` | Inbox, fora do escopo | Ver P8 |
| `src/test/conversationDetection.test.js` + `src/test/helpers/conversationDetection.js` | espelha `useInboxConversationList.js` | Inbox, fora do escopo | Ver P8 |
| `lib/billing/__tests__/listPaymentsForStore.test.js` | 1 (merge reimplementado inline) | Assinatura Nave, fora do escopo | Ver P8 |

---

## 6. Fases 3 a 6 — Regras de negócio por área

A ordem segue a sua lista (ver P4). Cada área tem o mesmo ciclo:

1. **Catálogo de regras:** extraio do código, de `docs/superpowers/specs/` e de `docs/flows/` uma lista numerada (ex.: `FIN-012`). Cada item traz: enunciado em português, onde está no código, exemplos com valores, e se já existe teste.
   - Arquivo: `docs/harness/regras-<area>.md`.
2. **Validação:** você confirma, corrige ou descarta cada regra. Regra não validada não vira teste.
3. **Testes:** para cada regra validada, pelo menos um caso normal e os casos de borda e de erro que se aplicam. Handlers são testados com Appwrite simulado (status HTTP, payload gravado, permissões por academia).
4. **Rastreabilidade:** o catálogo ganha a coluna "teste", com o arquivo e o nome do caso.
5. **Divergências:** se o código contrariar uma regra validada, é bug: corrijo no mesmo PR (decisão 12) e registro no catálogo.

**Pronto (por área):** toda regra validada tem teste passando, e a coluna "teste" do catálogo está preenchida.

### Inventário inicial (módulos de lógica e handlers; classificação por nome de arquivo, será refinada no catálogo)

**Financeiro:** 209 arquivos, cerca de 13,9 mil linhas, 60% cobertas, 40 arquivos sem teste. Maiores lacunas:
`bankReconciliationHandler` (21%), `financeForecastHandler` (26%), `financeTxHandler` (26%), `financeTxApi` (0%), `runCollectionOverdueCron` (0%), `runFinanceWhatsappAlerts` (0%), `cashShiftHandler` (0%), `importFinanceHandler` / `importFinanceTxHandler` (0%), `financeTxReverse` (35%), `financeStatementsHandler` (0%), `payablesData` (3%), `financeJournalServer` (5%).
*Exemplo de regra a validar já encontrada:* o estorno PagBank devolve sucesso mesmo se falhar o estorno do lançamento no financeiro (só registra no log).

**CRM:** 73 arquivos, cerca de 3,1 mil linhas, 43% cobertas, 21 sem teste. Maiores lacunas:
`useLeadStore` (10%), `api/leads.js` (0%), `publicExperimentalBook` (11%), `followupCopilotHandler` (0%), `publicExperimentalHandler` (0%), `followupContactServer` (2%), `followupInboundHandler` (0%), `pipelineStagesConfig` (22%).

**Vendas/estoque:** 91 arquivos, cerca de 7,1 mil linhas, 41% cobertas, 24 sem teste. Maiores lacunas:
`productCatalogDb` (17%), `productsHandler` (0%), `salesCreateHandler` (0%), `salesUpdateItemHandler` (24%), `inventoryMoveHandler` (5%), `inventoryHandler` (0%), `salesMirror` (3%), `salesHistoryHandler` (0%), `kimonoLoanExecute` (0%).

**Alunos e matrícula:** 65 arquivos, cerca de 3,9 mil linhas, 43% cobertas, 13 sem teste. Maiores lacunas:
`useStudentStore` (8%), `studentsHandler` (0%), `runPlanFreezeCron` (0%), `planFreezeExecute` (30%), `planFreeze` (4%), `publicEnrollmentEnroll` (10%), `performEnrollment` (0%), `publicEnrollmentHandler` (0%), `planFreezeProjectionServer` (3%).

**Fora do escopo** (salvo decisão em contrário, ver P5): `lib/billing` (assinatura do próprio Nave via Asaas, não mensalidade de aluno), `functions/sales_create` e `functions/sales_cancel` (marcadas DEPRECATED), inbox/agente de IA, catraca, contratos e componentes React.

---

## 7. Fase final — Fechamento

1. `npm run test:ci` verde. Os limiares de cobertura atuais são mantidos: não os removo nem adiciono novos.
2. `HARNESS.md`: convenção, comandos e links para os catálogos `docs/harness/regras-*.md`.
3. PR único para `main`, com um commit por fase e a lista das regras validadas e dos bugs corrigidos.

---

## 8. Pendências (bloqueiam o início)

- ~~**P1:** validar R1 a R6 (§ 3.2).~~ Respondido (§ 3.4); R1 virou P7.
- **P2 — Dados reais:** não tenho acesso ao seu Appwrite daqui (não há endpoint nem credenciais neste ambiente). Dados de alunos no repositório também têm implicação de LGPD. Opções:
  - (a) você exporta casos reais e eu **pseudonimizo** nome, telefone, CPF, e-mail e endereço antes de entrarem no repositório; valores, datas, planos e status ficam reais;
  - (b) dados reais sem alteração, fora do git, com testes que pulam quando o arquivo não existe;
  - (c) outro.
- **P3:** os **stores Zustand** (`useLeadStore`, `useStudentStore`, etc. — lógica de negócio do frontend que conversa com o Appwrite) entram no escopo? E os **hooks React**?
- **P4:** a ordem Financeiro → CRM → Vendas/estoque → Alunos/matrícula é a prioridade?
- **P5:** confirmar o que fica fora: `lib/billing`, `functions/inventory_move` e `functions/finance_tx` (Appwrite Functions sem marca de descontinuada).
- **P6:** nomes dos testes novos (texto do `it(...)`) em português ou inglês?- **P8 — Testes de cópia fora do escopo** (§ 5.2): manter como estão, apagar, ou reescrever contra o código real (pode exigir extrair a lógica do componente/hook para um módulo)?
- **P7 — Regra exata da R1:** quanto falta receber em cada caso:
  - (a) plano R$200 com desconto de R$30 (paga R$170); cobrança gerada antes do desconto por R$200; aluno pagou **R$100**. Falta R$100 (sobre a cobrança) ou R$70 (sobre o valor com desconto)?
  - (b) cobrança de R$300; o preço do plano baixou para R$200, **sem desconto**; aluno pagou R$100. Falta R$200 ou R$100?
  - Já protegido e mantido: no caso (a), se o aluno paga R$170, a mensalidade fica **quitada**, não parcial (correção `c4bf41a`).
