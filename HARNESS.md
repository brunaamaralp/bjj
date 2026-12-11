# Test Harness

## Rodar

| Comando | Quando usar |
|---|---|
| npm test | Durante desenvolvimento, rápido |
| npm run test:watch | Modo watch ao editar |
| npm run test:ci | Antes de qualquer commit de refactor |

## Estrutura

O teste fica junto da área do código que ele testa:

| Código testado | Onde fica o teste |
|---|---|
| `lib/server/**` e `api/*.js` | `lib/server/__tests__/` |
| `lib/<pasta>/**` (`billing`, `contracts`, `receipts`, `autentique`, `server/mcp`…) | `lib/<pasta>/__tests__/` |
| `lib/*.js` (compartilhado servidor + frontend) | `lib/__tests__/` |
| `src/**` (lib, store, hooks, componentes, páginas) | `src/test/` |

- Um teste que exercita código de servidor e de frontend fica com o **servidor**.
- Fluxo de handler com Appwrite/Zapster/Claude simulados: sufixo `.integration.test.js` (ex.: `lib/server/__tests__/financeClosingData.integration.test.js`).
- Apoio compartilhado: `src/test/helpers/` (`clock.js`, `httpMock.js`, `mockAppwrite.js`, `mockConversation.js`), `src/test/mocks/` e `src/test/fixtures/`.
- O `vitest.config.js` só procura testes em `src/test/` e `lib/**/__tests__/`. Teste fora desses lugares **não roda**.
- Caminhos antigos (`tests/unit`, `tests/integration`, testes soltos ao lado do código) citados em specs: ver [docs/harness/mapa-reorganizacao-testes.md](docs/harness/mapa-reorganizacao-testes.md).

## Ambiente determinístico

A suíte deve passar igual em qualquer máquina, com ou sem `.env`:

- **Fuso:** fixo em `America/Sao_Paulo` no `vitest.config.js`. Em datas literais, prefira offset explícito (`'2026-06-09T00:00:00-03:00'`).
- **"Hoje":** regra que depende da data atual usa `useFixedDate` de `src/test/helpers/clock.js`. Data fixa sem relógio fixo quebra quando o calendário anda.
- **IDs de coleção:** muitos módulos leem `process.env.*_COLLECTION_ID` quando são carregados. Defina a variável em `vi.hoisted(() => { process.env.X = '...'; })`, que roda antes dos imports. Definir no `beforeEach` é tarde demais: o teste só passa em máquina com `.env`.
- **`vi.mock` é relativo ao arquivo de teste.** Um caminho errado **não dá erro**: o mock só não é aplicado e o teste roda com o código real. Ao mover um teste, ajuste todos os `vi.mock`/`vi.doMock`.

## Regra de uso

Antes de rodar qualquer prompt de refatoração no Cursor:

1. npm run test:ci → todos passando → commit de checkpoint
2. Aplica o prompt de refatoração
3. npm run test:ci → verifica regressões
4. Se falhar → reverte ou corrige antes de continuar

## Módulos cobertos

- lib/constants.js — handoff, timeouts, retry config
- lib/server/zapsterWebhook.js — recebimento inbound, dispatch agente
- lib/server/agentRespond.js — resposta Claude, handoff guard, retry
- src/lib/inboxConversationState.js — updates otimistas read/unread
- Detecção de nova mensagem: `src/test/conversationDetection.test.js`. Atenção: testa uma **cópia** da lógica (`src/test/helpers/conversationDetection.js`), não o hook de produção
- **Financeiro / Lançamentos** — ver [docs/harness/finance-lancamentos.md](docs/harness/finance-lancamentos.md)
- **Financeiro / Plano de contas + categorias** — ver [docs/harness/finance-plano-contas.md](docs/harness/finance-plano-contas.md)

## Adicionando novos testes

Para cada novo módulo refatorado, criar (pastas conforme [Estrutura](#estrutura)):

- `<pasta de teste>/<modulo>.test.js`: lógica pura
- `lib/server/__tests__/<modulo>.integration.test.js`: fluxo de handler com mocks

Teste o código de produção importando o módulo real. Não copie a lógica para dentro do teste: um teste de cópia continua verde mesmo quando o código real quebra.

Rodar test:ci antes de marcar o módulo como concluído.

Plano em andamento (regras de negócio por área, com catálogo validado): [docs/superpowers/plans/2026-12-11-testes-unitarios.md](docs/superpowers/plans/2026-12-11-testes-unitarios.md).

## Cobertura atual (junho 2026)

| Métrica | Atual | Threshold |
|---|---|---|
| Lines | 63.22% | 61% |
| Functions | 73.80% | 71% |
| Branches | 49.68% | 47% |

| Arquivo | Lines | Testes |
|---|---|---|
| financeTxAggregate.js | 100% | 14 |
| inboxConversationState.js | 100% | — |
| bankReconciliationMatcher.js | 91.25% | 21 |
| financeTxFields.js | 87.24% | 53 |
| bankReconciliationValidation.js | 85.36% | 22 |
| financeAccountCategories.js | 84.84% | 28 |
| financeCategories.js | 83.92% | 36 |
| conversationsStore.js | 63.52% | 46 |
| constants.js | 73.91% | — |
| agentRespond.js | 57.93% | 5 integração |
| zapsterWebhook.js | 55.94% | 6 integração |
| financeClosingData.js | 33.78% | 19 |
| conversationsRealtime.js | 0% | frontend/realtime |

## Próximos ciclos

- **financeClosingData.js** — 33% lines; listFinancialTxForMonth e
  getCashClosing requerem mock Appwrite + Query
- **agentRespond.js** — 57% lines; lógica de construção de prompt e
  envio via Zapster ainda sem cobertura
- **conversationsRealtime.js** — requer jsdom + Appwrite Realtime mock,
  deixar para ciclo dedicado
- Meta: lines ≥ 67% após financeClosingData async
