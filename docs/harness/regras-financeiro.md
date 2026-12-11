# Catálogo de regras — Financeiro

Parte da Fase 3 do [plano de testes](../superpowers/plans/2026-12-11-testes-unitarios.md). Cada regra descreve **o que o código faz hoje**. Ela só vira teste depois de validada.

**Como validar:** responda por Id.
- **ok**: a regra está certa.
- **errado**: diga como deveria ser.
- **não sei**.

As marcadas **PERGUNTA** ou **PROVÁVEL BUG** precisam de resposta explícita.

**Lotes:**
1. Mensalidades (este documento)
2. Lançamentos e estornos
3. Taxas de cartão e recebedores
4. Conciliação bancária
5. Fechamento mensal, DRE e DFC
6. Contas a pagar e recorrência
7. Régua de cobrança e lembretes por WhatsApp
8. PagBank
9. Caixa (turno)
10. Importação

Colunas:
- **Teste hoje:** *sim* (coberta), *parcial* (só parte dos casos) ou *não*.
- **Validação:** sua resposta (⬜ = pendente).

---

## Lote 1 — Mensalidades

### 1.1 Valor da mensalidade

| Id | Regra (como funciona hoje) | Exemplo | Onde | Teste hoje | Validação |
|---|---|---|---|---|---|
| FIN-001 | O valor-base é o **preço acordado na matrícula** (`plan_price` do aluno). Sem ele, vale o preço do plano no catálogo | Catálogo R$200, aluno matriculado a R$180 → base R$180 | `src/lib/planBilling.js` `resolveStudentPlanBasePrice` | sim | ⬜ |
| FIN-002 | Desconto individual **fixo (R$)** ou **percentual (%)** sobre o valor-base. Nunca fica negativo; arredonda em centavos | R$200 com 10% → R$180. R$200 com R$30 → R$170 | `calcFinalPrice` | sim | ⬜ |
| FIN-003 | **PERGUNTA.** Limites do desconto: percentual vai até **100%** (mensalidade R$0); desconto fixo precisa ser **menor** que o valor do plano. A diferença é intencional? | Plano R$200: 100% → aceito (R$0). Fixo R$200 → recusado | `validateEnrollmentDiscount` | não | ⬜ |
| FIN-004 | Plano marcado como **isento**: valor R$0, sem vencimento, status "Isento". Fica fora da régua, da inadimplência e dos KPIs. O plano "Isento" embutido aparece sempre na lista (R3, já validada) | Aluno no plano "Bolsista" (isento) → "Isento", vencimento "—" | `isExemptPlan`, `getPaymentRowStatus`, `ensureBuiltinExemptPlan` | parcial | ⬜ |
| FIN-005 | Cobrança gerada **antes** de um desconto: o valor esperado fica limitado ao preço com o desconto atual. Pagar o valor com desconto **quita** a mensalidade (não fica parcial). Origem: sua correção de 18/out (`c4bf41a`) | Cobrança gerada a R$200; depois desconto de R$30 → esperado R$170. Pagou R$170 → **Pago** | `src/lib/collectionOverdue.js` `capAmountByLivePlanPrice` | sim | ⬜ |
| FIN-006 | **PERGUNTA (R1).** Pagamento parcial: quanto falta receber. Hoje o teto do FIN-005 também vale depois de um pagamento parcial. Você disse que esperava R$200 no exemplo da R1; falta saber a regra exata (casos a e b no fim deste documento) | Cobrança R$300, plano hoje R$200, pagou R$100 → hoje falta **R$100**; você espera **R$200** | `openMensalidadeAmount`, `expectedAmountForStudent` | teste existente falhando | ⬜ |
| FIN-007 | **PERGUNTA.** Ao mudar o desconto do aluno, **todas** as mensalidades pendentes são recalculadas para o novo valor, **inclusive de meses passados já em atraso**. Parciais e pagas não mudam. Meses passados também devem mudar? | Aluno com março e abril em atraso a R$200 ganha R$30 de desconto em maio → março e abril passam a R$170 | `src/lib/recalcPendingPaymentsOnDiscount.js` | sim (sem caso de mês passado) | ⬜ |

### 1.2 Registro de pagamento

| Id | Regra (como funciona hoje) | Exemplo | Onde | Teste hoje | Validação |
|---|---|---|---|---|---|
| FIN-008 | **PERGUNTA.** Valor recebido **menor** que o esperado (diferença acima de R$0,004) → **Parcial**. Igual ou **maior** → **Pago**, com o valor recebido registrado. Pagamento acima do esperado deve mesmo virar Pago sem nenhum aviso? | Esperado R$200: recebeu R$150 → Parcial; recebeu R$220 → Pago (R$220) | `src/components/finance/MensalidadesPanel.jsx` (dentro do componente) | não | ⬜ |
| FIN-009 | **PERGUNTA.** O formulário aceita **valor R$0**. Como não é menor que o esperado, a mensalidade fica **Pago** com R$0. O guia do fluxo (`docs/flows/financeiro/a-receber-mensalidades.md`, item 12) diz o contrário: "valor zero → erro no campo". Qual está certo? | Esperado R$200, registra R$0 → hoje: **Pago** | `src/lib/mensalidadesPaymentForm.js`, `MensalidadesPanel.jsx` | sim (aceite do zero) | ⬜ |
| FIN-010 | **Duplicata:** mesmo aluno, mesmo valor (diferença menor que R$0,005), mesma data e mesmo mês de referência → recusado. A data comparada é a do pagamento; sem ela, o vencimento; sem ele, o dia 1º do mês de referência | Dois PIX de R$200 em 05/03 para março → o segundo é recusado. R$200 em 05/03 e R$200 em 06/03 → os dois passam | `lib/server/studentPaymentsHandler.js` `findDuplicatePayment` | parcial (só a escolha da data) | ⬜ |
| FIN-011 | Valor aceito pelo servidor: de R$0 a R$1.000.000 | R$1.000.001 → recusado | `validateAmount` | não | ⬜ |
| FIN-012 | **Dinheiro:** valor recebido menor que o da mensalidade → erro no campo. Se houver troco e a academia tiver conta bancária cadastrada, o troco precisa de uma conta de saída válida (vem preenchida quando há uma padrão) | Mensalidade R$200, recebeu R$150 em dinheiro → erro. Recebeu R$250 → troco R$50, com a conta de onde saiu | `validateMensalidadesPaymentForm` | sim | ⬜ |
| FIN-013 | **PROVÁVEL BUG.** Data de pagamento no futuro pede confirmação, mas **a data de amanhã não é tratada como futura** (só depois de amanhã). A data é lida em UTC, e meia-noite UTC ainda é "hoje" em São Paulo. Proposta: comparar pelo dia em São Paulo | Hoje 11/12: pagamento com data 12/12 → **sem aviso**; 13/12 → aviso | `src/lib/validations.js` `isPaymentDateInFuture` | não | ⬜ |

### 1.3 Vencimento e atraso

| Id | Regra (como funciona hoje) | Exemplo | Onde | Teste hoje | Validação |
|---|---|---|---|---|---|
| FIN-014 | **PROVÁVEL BUG.** Vencimento = dia de vencimento do aluno no mês (ou a data gravada na cobrança). Quando o dia **não existe no mês**, a data **passa para o mês seguinte**, tanto na tela quanto na cobrança gerada pelo servidor. Proposta: usar o último dia do mês | Aluno com vencimento dia 31: fevereiro vence em **03/03**, abril em **01/05**. Dia 30 em fevereiro → 02/03 | `src/lib/collectionOverdue.js` `dueDateInMonth`, `lib/studentPaymentMaterialization.js` | parcial (só dia 10) | ⬜ |
| FIN-015 | Dias de atraso = dias corridos entre o vencimento e hoje (fuso de São Paulo). "A vencer" = vence em até 7 dias | Vencimento 10/03, hoje 15/03 → 5 dias de atraso. Vencimento 20/03, hoje 15/03 → "A vencer" | `getPaymentRowStatus` | sim | ⬜ |
| FIN-016 | **PROVÁVEL BUG.** Status na grade, em ordem de prioridade: Isento → Trancado gravado → Pago → Coberto → Aguardando → Parcial → Pendente (atrasado) / A vencer / Não registrado. **Trancamento que só está no cadastro do aluno** (o mês ainda não ganhou a cobrança "Trancado") **não aparece como Trancado**: a grade mostra "A vencer" ou "Não registrado". A régua exclui o aluno corretamente (FIN-018); o erro é só o rótulo. Proposta: mostrar "Trancado" | Aluno trancado de fev a jun, março com cobrança pendente → hoje mostra **"A vencer"**; sem cobrança → **"Não registrado"** | `src/lib/paymentStatus.js` `resolveGridDisplayStatus` | sim (sem esse caso) | ⬜ |
| FIN-017 | Parcial com vencimento passado **conta como atraso** para régua e recepção, embora a grade mostre "Parcial" | Pagou R$100 de R$200, vencimento há 3 dias → entra como atrasado | `getPaymentRowStatus` (ramo `partial`) | sim | ⬜ |
| FIN-018 | Entra na **régua de cobrança**: pendente com atraso de pelo menos N dias (padrão 1). Isento e trancado nunca entram | 1 dia de atraso → entra; trancado com 30 dias → não entra | `isOverdueForCollection` | sim | ⬜ |
| FIN-019 | **Recepção:** "vence hoje", "vence na semana" (1 a 7 dias) e "atrasado". Pago, coberto, trancado e isento não aparecem | Vence amanhã → "vence na semana" | `getReceptionDueBucket` | sim | ⬜ |

### 1.4 Pacotes (trimestral, semestral, anual)

| Id | Regra (como funciona hoje) | Exemplo | Onde | Teste hoje | Validação |
|---|---|---|---|---|---|
| FIN-020 | Pacote de N meses: o **1º mês fica Pago com o valor total**; os N−1 seguintes ficam **Cobertos**, sem novo recebimento, com a nota "Coberto por plano … — pagamento de …" | Trimestral R$540 pago em março → março Pago (R$540); abril e maio Cobertos | `src/lib/bundleCoverage.js` `buildCoverageMonthSpecs` | sim | ⬜ |
| FIN-021 | Pacote aplicado sobre mês que já tem registro: **Pago ou Parcial** são mantidos; qualquer outro (ex.: Pendente) vira Coberto | Abril já estava Pago à parte → continua Pago; maio Pendente → Coberto | `resolveBundleMonthAction` | sim | ⬜ |
| FIN-022 | Mês coberto por pacote pago **nunca** aparece como pendente ou atrasado, mesmo que tenha sobrado uma cobrança pendente nesse mês | Maio coberto pelo trimestral com pendente residual → "Coberto", fora da régua | `effectivePaymentForBundleCoverage` | sim | ⬜ |
| FIN-023 | **Cobertura histórica** (migração / pagos antes do sistema): de 1 a 24 meses, todos Cobertos, valor R$0 e **sem lançamento no caixa** | Aluno que pagou o ano antes de usar o Nave → 12 meses Cobertos, nada no caixa | `buildHistoricalCoverageMonthSpecs` | sim | ⬜ |

### Perguntas deste lote (resumo)

- **FIN-003:** desconto de 100% aceito, mas desconto fixo igual ao preço recusado. É intencional?
- **FIN-006 (R1):** quanto falta receber em cada caso?
  - (a) Plano R$200 com desconto de R$30 (valor R$170); cobrança gerada antes do desconto por R$200; o aluno pagou R$100. Falta R$100 (sobre a cobrança) ou R$70 (sobre o valor com desconto)?
  - (b) Cobrança de R$300; o preço do plano baixou para R$200, sem desconto; o aluno pagou R$100. Falta R$200 ou R$100?
- **FIN-007:** ao mudar o desconto, mensalidades passadas já em atraso também mudam de valor?
- **FIN-008:** pagamento acima do esperado vira Pago sem aviso?
- **FIN-009:** pagamento de R$0 deve virar Pago, ser recusado ou outra coisa?
- **FIN-013, FIN-014 e FIN-016 (prováveis bugs):** confirma as correções propostas (aviso já para amanhã; vencimento no último dia do mês; "Trancado" na grade quando o trancamento só está no cadastro)?
