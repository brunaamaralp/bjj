# Mapa da reorganização de testes (dezembro/2026)

Em dezembro/2026 os testes foram movidos para a convenção do [HARNESS.md](../../HARNESS.md#estrutura): servidor e código compartilhado em `lib/**/__tests__/` (ao lado do código), frontend em `src/test/`. A pasta `tests/` deixou de existir.

Specs e planos datados em `docs/superpowers/` citam os caminhos antigos. Use esta tabela para achar o arquivo atual. Os 209 arquivos foram movidos com `git mv`, então `git log --follow <arquivo novo>` mostra o histórico (nos fundidos, o histórico é o do arquivo que manteve o nome).

## Arquivos fundidos

Pares com o mesmo nome e só lógica pura (sem `vi.mock`) viraram um arquivo único. Os casos do segundo arquivo ficam no fim, depois do comentário `// --- Casos vindos de ...`.

| Arquivo atual | Juntou |
|---|---|
| `src/test/financeiroOverview.test.js` | `src/test/financeiroOverview.test.js` + `src/lib/financeiroOverview.test.js` |
| `lib/server/__tests__/bankReconciliationMatcher.test.js` | `tests/unit/finance/bankReconciliationMatcher.test.js` + `src/test/bankReconciliationMatcher.test.js` |
| `lib/server/__tests__/bankReconciliationValidation.test.js` | `tests/unit/finance/bankReconciliationValidation.test.js` + `src/test/bankReconciliationValidation.test.js` |
| `src/test/financeAccountCategories.test.js` | `src/test/financeAccountCategories.test.js` + `tests/unit/finance/financeAccountCategories.test.js` |
| `lib/server/__tests__/financeTxAggregate.test.js` | `tests/unit/finance/financeTxAggregate.test.js` + `src/test/financeTxAggregate.test.js` |

## Sufixos

- `*.integration.test.js`: vieram de `tests/integration/` (fluxo de handler com Appwrite/Zapster/Claude simulados).
- `conversationsStore.unread.test.js`: casos de contagem de não lidas que estavam em `src/test/conversationsStore.test.js`, mantidos separados porque o outro arquivo simula `node-appwrite`.

## Tabela completa

| Caminho antigo | Caminho atual |
|---|---|
| `lib/agentActionConfig.test.js` | `lib/__tests__/agentActionConfig.test.js` |
| `lib/billing/cancelSubscription.test.js` | `lib/billing/__tests__/cancelSubscription.test.js` |
| `lib/billing/listPaymentsForStore.test.js` | `lib/billing/__tests__/listPaymentsForStore.test.js` |
| `lib/billing/planOrder.test.js` | `lib/billing/__tests__/planOrder.test.js` |
| `lib/billing/resetAcademyPlan.test.js` | `lib/billing/__tests__/resetAcademyPlan.test.js` |
| `lib/billing/webhookHandlers.test.js` | `lib/billing/__tests__/webhookHandlers.test.js` |
| `lib/server/agentActionExecutor.test.js` | `lib/server/__tests__/agentActionExecutor.test.js` |
| `lib/server/agentActionInterpret.test.js` | `lib/server/__tests__/agentActionInterpret.test.js` |
| `lib/server/agentActionPolicy.test.js` | `lib/server/__tests__/agentActionPolicy.test.js` |
| `lib/server/agentRespondMetrics.test.js` | `lib/server/__tests__/agentRespondMetrics.test.js` |
| `lib/server/agentStateMerge.test.js` | `lib/server/__tests__/agentStateMerge.test.js` |
| `lib/server/claudeClient.test.js` | `lib/server/__tests__/claudeClient.test.js` |
| `lib/server/claudeClient.usage.test.js` | `lib/server/__tests__/claudeClient.usage.test.js` |
| `lib/server/conversationTimeline.test.js` | `lib/server/__tests__/conversationTimeline.test.js` |
| `lib/server/friendlyError.test.js` | `lib/server/__tests__/friendlyError.test.js` |
| `lib/server/leadHistorySummary.test.js` | `lib/server/__tests__/leadHistorySummary.test.js` |
| `lib/server/nlAcademyQuery.test.js` | `lib/server/__tests__/nlAcademyQuery.test.js` |
| `lib/server/nlActionContextFetch.test.js` | `lib/server/__tests__/nlActionContextFetch.test.js` |
| `lib/server/publicEnrollmentEnroll.test.js` | `lib/server/__tests__/publicEnrollmentEnroll.test.js` |
| `lib/server/updateStudentServer.test.js` | `lib/server/__tests__/updateStudentServer.test.js` |
| `src/lib/__tests__/automationAudience.test.js` | `src/test/automationAudience.test.js` |
| `src/lib/financeiroOverview.test.js` | `src/test/financeiroOverview.test.js` (fundido) |
| `src/pages/__tests__/PagBankCardEnrollment.test.jsx` | `src/test/PagBankCardEnrollment.test.jsx` |
| `src/test/agentProcess.test.js` | `lib/server/__tests__/agentProcess.test.js` |
| `src/test/aiFeaturePolicy.test.js` | `lib/server/__tests__/aiFeaturePolicy.test.js` |
| `src/test/aiPromptLimits.test.js` | `lib/__tests__/aiPromptLimits.test.js` |
| `src/test/attendanceDocument.test.js` | `lib/__tests__/attendanceDocument.test.js` |
| `src/test/auditLog.test.js` | `lib/server/__tests__/auditLog.test.js` |
| `src/test/autentiqueAutoSign.test.ts` | `lib/contracts/__tests__/autentiqueAutoSign.test.ts` |
| `src/test/autentiqueService.test.ts` | `lib/autentique/__tests__/autentiqueService.test.ts` |
| `src/test/autentiqueWebhook.test.js` | `lib/contracts/__tests__/autentiqueWebhook.test.js` |
| `src/test/automationCore.test.js` | `lib/__tests__/automationCore.test.js` |
| `src/test/automationsCronFrequent.test.js` | `lib/server/__tests__/automationsCronFrequent.test.js` |
| `src/test/bankBalanceProof.test.js` | `lib/server/__tests__/bankBalanceProof.test.js` |
| `src/test/bankReconciliationConfirm.test.js` | `lib/server/__tests__/bankReconciliationConfirm.test.js` |
| `src/test/bankReconciliationMatcher.test.js` | `lib/server/__tests__/bankReconciliationMatcher.test.js` (fundido) |
| `src/test/bankReconciliationValidation.test.js` | `lib/server/__tests__/bankReconciliationValidation.test.js` (fundido) |
| `src/test/bankReconClosingHints.test.js` | `lib/server/__tests__/bankReconClosingHints.test.js` |
| `src/test/bankReconRegisterPayment.test.js` | `lib/server/__tests__/bankReconRegisterPayment.test.js` |
| `src/test/bankStatementPayerName.test.js` | `lib/server/__tests__/bankStatementPayerName.test.js` |
| `src/test/bookingCore.test.js` | `lib/__tests__/bookingCore.test.js` |
| `src/test/buildAutentiqueDocumentMeta.test.ts` | `lib/contracts/__tests__/buildAutentiqueDocumentMeta.test.ts` |
| `src/test/catracaVinculo.test.js` | `lib/__tests__/catracaVinculo.test.js` |
| `src/test/contractHttp.test.ts` | `lib/contracts/__tests__/contractHttp.test.ts` |
| `src/test/contractPreviewHtml.test.js` | `lib/contracts/__tests__/contractPreviewHtml.test.js` |
| `src/test/contractSendDiagnostics.test.js` | `lib/contracts/__tests__/contractSendDiagnostics.test.js` |
| `src/test/contractSignatureFooter.test.js` | `lib/contracts/__tests__/contractSignatureFooter.test.js` |
| `src/test/contractSignerLayout.test.ts` | `lib/contracts/__tests__/contractSignerLayout.test.ts` |
| `src/test/controlidCooldown.test.js` | `lib/__tests__/controlidCooldown.test.js` |
| `src/test/controlidOverdueAccess.test.js` | `lib/server/__tests__/controlidOverdueAccess.test.js` |
| `src/test/controlidRelease.test.js` | `lib/__tests__/controlidRelease.test.js` |
| `src/test/controlidSettings.test.js` | `lib/__tests__/controlidSettings.test.js` |
| `src/test/conversationListMeta.test.js` | `lib/server/__tests__/conversationListMeta.test.js` |
| `src/test/conversationMessages.test.js` | `lib/server/__tests__/conversationMessages.test.js` |
| `src/test/conversationsStore.test.js` | `lib/server/__tests__/conversationsStore.unread.test.js` |
| `src/test/conversationTriageDismissed.test.js` | `lib/server/__tests__/conversationTriageDismissed.test.js` |
| `src/test/cronTasksDue.test.js` | `lib/server/__tests__/cronTasksDue.test.js` |
| `src/test/enrichContractSigners.test.js` | `lib/contracts/__tests__/enrichContractSigners.test.js` |
| `src/test/ensureWhatsAppInboundLead.test.js` | `lib/server/__tests__/ensureWhatsAppInboundLead.test.js` |
| `src/test/financeClosingHandler.test.js` | `lib/server/__tests__/financeClosingHandler.test.js` |
| `src/test/financeClosingSnapshot.test.js` | `lib/server/__tests__/financeClosingSnapshot.test.js` |
| `src/test/financeForecastHandler.test.js` | `lib/server/__tests__/financeForecastHandler.test.js` |
| `src/test/financeOverviewCashInflows.test.js` | `lib/server/__tests__/financeOverviewCashInflows.test.js` |
| `src/test/financeOverviewPayload.test.js` | `lib/server/__tests__/financeOverviewPayload.test.js` |
| `src/test/financeReceivablesData.test.js` | `lib/server/__tests__/financeReceivablesData.test.js` |
| `src/test/financeReceivablesHandler.test.js` | `lib/server/__tests__/financeReceivablesHandler.test.js` |
| `src/test/financeReceivablesSnapshot.test.js` | `lib/server/__tests__/financeReceivablesSnapshot.test.js` |
| `src/test/financeRecurrence.test.js` | `lib/server/__tests__/financeRecurrence.test.js` |
| `src/test/financeSummaryHandler.test.js` | `lib/server/__tests__/financeSummaryHandler.test.js` |
| `src/test/financeTxAggregate.test.js` | `lib/server/__tests__/financeTxAggregate.test.js` (fundido) |
| `src/test/financeTxAssignBankAccount.test.js` | `lib/server/__tests__/financeTxAssignBankAccount.test.js` |
| `src/test/financeTxMetadataNormalization.test.js` | `lib/server/__tests__/financeTxMetadataNormalization.test.js` |
| `src/test/financeTxPage.test.js` | `lib/server/__tests__/financeTxPage.test.js` |
| `src/test/financeTxQueryLedgerRegime.test.js` | `lib/server/__tests__/financeTxQueryLedgerRegime.test.js` |
| `src/test/financeTxQueryOperational.test.js` | `lib/server/__tests__/financeTxQueryOperational.test.js` |
| `src/test/financeTxQueryTruncated.test.js` | `lib/server/__tests__/financeTxQueryTruncated.test.js` |
| `src/test/financeTxReverse.test.js` | `lib/server/__tests__/financeTxReverse.test.js` |
| `src/test/followupAcademyQuery.test.js` | `lib/server/__tests__/followupAcademyQuery.test.js` |
| `src/test/followupCopilotMessages.test.js` | `lib/server/__tests__/followupCopilotMessages.test.js` |
| `src/test/followupInboundFromLeads.test.js` | `lib/server/__tests__/followupInboundFromLeads.test.js` |
| `src/test/humanizeAutentiqueError.test.js` | `lib/autentique/__tests__/humanizeAutentiqueError.test.js` |
| `src/test/inboxHandoffPresentation.test.js` | `lib/__tests__/inboxHandoffPresentation.test.js` |
| `src/test/inboxHandoffRegression.test.js` | `lib/__tests__/inboxHandoffRegression.test.js` |
| `src/test/inboxListLeadEnrichment.test.js` | `lib/server/__tests__/inboxListLeadEnrichment.test.js` |
| `src/test/inboxListStatsCache.test.js` | `lib/server/__tests__/inboxListStatsCache.test.js` |
| `src/test/inboxMediaService.test.js` | `lib/server/__tests__/inboxMediaService.test.js` |
| `src/test/inboxProfileAvatars.test.js` | `lib/server/__tests__/inboxProfileAvatars.test.js` |
| `src/test/inventoryMoveFinanceLink.test.js` | `lib/server/__tests__/inventoryMoveFinanceLink.test.js` |
| `src/test/inventoryMovementsReportHandler.test.js` | `lib/server/__tests__/inventoryMovementsReportHandler.test.js` |
| `src/test/inventoryMovesList.test.js` | `lib/server/__tests__/inventoryMovesList.test.js` |
| `src/test/leadContractVariables.test.ts` | `lib/contracts/__tests__/leadContractVariables.test.ts` |
| `src/test/listCatalogFetchCoalesce.test.js` | `lib/server/__tests__/listCatalogFetchCoalesce.test.js` |
| `src/test/mapNotificationDoc.test.js` | `lib/server/__tests__/mapNotificationDoc.test.js` |
| `src/test/messagesRecentBackfillCron.test.js` | `lib/server/__tests__/messagesRecentBackfillCron.test.js` |
| `src/test/nlAction.test.js` | `lib/server/__tests__/nlAction.test.js` |
| `src/test/nlStockMatch.test.js` | `lib/__tests__/nlStockMatch.test.js` |
| `src/test/normalizePhone.test.js` | `lib/contracts/__tests__/normalizePhone.test.js` |
| `src/test/outboundSentMediaBackfill.test.js` | `lib/server/__tests__/outboundSentMediaBackfill.test.js` |
| `src/test/parseAutentiqueErrors.test.js` | `lib/autentique/__tests__/parseAutentiqueErrors.test.js` |
| `src/test/paymentNlUpdates.test.js` | `lib/__tests__/paymentNlUpdates.test.js` |
| `src/test/paymentReceiptText.test.js` | `lib/receipts/__tests__/paymentReceiptText.test.js` |
| `src/test/planFreezeCore.test.js` | `lib/__tests__/planFreezeCore.test.js` |
| `src/test/planFreezeProjection.test.js` | `lib/__tests__/planFreezeProjection.test.js` |
| `src/test/proactiveWhatsappGate.test.js` | `lib/__tests__/proactiveWhatsappGate.test.js` |
| `src/test/productCatalogDb.test.js` | `lib/server/__tests__/productCatalogDb.test.js` |
| `src/test/productDeletePolicy.test.js` | `lib/server/__tests__/productDeletePolicy.test.js` |
| `src/test/profileNoteHandler.test.js` | `lib/server/__tests__/profileNoteHandler.test.js` |
| `src/test/profileNoteNotify.test.js` | `lib/server/__tests__/profileNoteNotify.test.js` |
| `src/test/receiptPdfLayout.test.js` | `lib/receipts/__tests__/receiptPdfLayout.test.js` |
| `src/test/registeredStudentPhones.test.js` | `lib/__tests__/registeredStudentPhones.test.js` |
| `src/test/rehydrateConversationMedia.test.js` | `lib/server/__tests__/rehydrateConversationMedia.test.js` |
| `src/test/renderPaymentReceiptPdf.test.js` | `lib/receipts/__tests__/renderPaymentReceiptPdf.test.js` |
| `src/test/renderSaleReceiptPdf.test.js` | `lib/receipts/__tests__/renderSaleReceiptPdf.test.js` |
| `src/test/reports.test.js` | `lib/__tests__/reports.test.js` |
| `src/test/reportsFinanceParity.test.js` | `lib/server/__tests__/reportsFinanceParity.test.js` |
| `src/test/reportsPeople.test.js` | `lib/server/__tests__/reportsPeople.test.js` |
| `src/test/resolveUserDisplayName.test.js` | `lib/server/__tests__/resolveUserDisplayName.test.js` |
| `src/test/saleAcademyScope.test.js` | `lib/server/__tests__/saleAcademyScope.test.js` |
| `src/test/saleCmvLedgerRegime.test.js` | `lib/server/__tests__/saleCmvLedgerRegime.test.js` |
| `src/test/salePaymentRules.test.js` | `lib/server/__tests__/salePaymentRules.test.js` |
| `src/test/salesDailyReport.test.js` | `lib/server/__tests__/salesDailyReport.test.js` |
| `src/test/salesDailyReportExtras.test.js` | `lib/server/__tests__/salesDailyReportExtras.test.js` |
| `src/test/salesDailyReportHandler.test.js` | `lib/server/__tests__/salesDailyReportHandler.test.js` |
| `src/test/signContract.test.ts` | `lib/__tests__/signContract.test.ts` |
| `src/test/stockEntryCorrection.test.js` | `lib/server/__tests__/stockEntryCorrection.test.js` |
| `src/test/stockEntryPhase3.test.js` | `lib/server/__tests__/stockEntryPhase3.test.js` |
| `src/test/stockMoveFields.test.js` | `lib/server/__tests__/stockMoveFields.test.js` |
| `src/test/stockMovesPaymentConciliation.test.js` | `lib/server/__tests__/stockMovesPaymentConciliation.test.js` |
| `src/test/stockProductMap.test.js` | `lib/server/__tests__/stockProductMap.test.js` |
| `src/test/studentAcademyRepair.test.js` | `lib/server/__tests__/studentAcademyRepair.test.js` |
| `src/test/studentOverdueSync.test.js` | `lib/server/__tests__/studentOverdueSync.test.js` |
| `src/test/studentPaymentBundleCreate.test.js` | `lib/server/__tests__/studentPaymentBundleCreate.test.js` |
| `src/test/studentPaymentFinancialTxMirror.test.js` | `lib/server/__tests__/studentPaymentFinancialTxMirror.test.js` |
| `src/test/studentPaymentMaterialization.test.js` | `lib/__tests__/studentPaymentMaterialization.test.js` |
| `src/test/studentPaymentMirrorCancel.test.js` | `lib/server/__tests__/studentPaymentMirrorCancel.test.js` |
| `src/test/studentPaymentReconcileCore.test.js` | `lib/server/__tests__/studentPaymentReconcileCore.test.js` |
| `src/test/studentPaymentReconcileList.test.js` | `lib/server/__tests__/studentPaymentReconcileList.test.js` |
| `src/test/studentPaymentsDuplicate.test.js` | `lib/server/__tests__/studentPaymentsDuplicate.test.js` |
| `src/test/studentPaymentsHandler.test.js` | `lib/server/__tests__/studentPaymentsHandler.test.js` |
| `src/test/studentsListQuery.test.js` | `lib/server/__tests__/studentsListQuery.test.js` |
| `src/test/taskCompletionFields.test.js` | `lib/server/__tests__/taskCompletionFields.test.js` |
| `src/test/taskFilters.test.js` | `lib/server/__tests__/taskFilters.test.js` |
| `src/test/taskTemplateStore.test.js` | `lib/server/__tests__/taskTemplateStore.test.js` |
| `src/test/whatsappGroupContext.test.js` | `lib/__tests__/whatsappGroupContext.test.js` |
| `src/test/whatsappTemplateDefaults.test.js` | `lib/__tests__/whatsappTemplateDefaults.test.js` |
| `src/test/zapsterInstancePhone.test.js` | `lib/__tests__/zapsterInstancePhone.test.js` |
| `src/test/zapsterInstances.test.js` | `lib/server/__tests__/zapsterInstances.test.js` |
| `src/test/zapsterRecipientProfile.test.js` | `lib/server/__tests__/zapsterRecipientProfile.test.js` |
| `src/test/zapsterSenderMeta.test.js` | `lib/server/__tests__/zapsterSenderMeta.test.js` |
| `src/test/zapsterSendMedia.test.js` | `lib/server/__tests__/zapsterSendMedia.test.js` |
| `src/test/zapsterWebhook.test.js` | `lib/server/__tests__/zapsterWebhook.test.js` |
| `tests/integration/agentRespond.test.js` | `lib/server/__tests__/agentRespond.integration.test.js` |
| `tests/integration/financeClosingData.test.js` | `lib/server/__tests__/financeClosingData.integration.test.js` |
| `tests/integration/helpers/mockAppwrite.js` | `src/test/helpers/mockAppwrite.js` |
| `tests/integration/helpers/mockConversation.js` | `src/test/helpers/mockConversation.js` |
| `tests/integration/markSeen.test.js` | `lib/server/__tests__/markSeen.integration.test.js` |
| `tests/integration/zapsterWebhook.test.js` | `lib/server/__tests__/zapsterWebhook.integration.test.js` |
| `tests/unit/attendance/attendanceFrequencyCore.test.js` | `lib/server/__tests__/attendanceFrequencyCore.test.js` |
| `tests/unit/attendance/attendanceRetentionCore.test.js` | `lib/__tests__/attendanceRetentionCore.test.js` |
| `tests/unit/attendance/attendanceRetentionHandler.test.js` | `lib/server/__tests__/attendanceRetentionHandler.test.js` |
| `tests/unit/constants.test.js` | `lib/__tests__/constants.test.js` |
| `tests/unit/conversationDetection.test.js` | `src/test/conversationDetection.test.js` |
| `tests/unit/conversationsStore.test.js` | `lib/server/__tests__/conversationsStore.test.js` |
| `tests/unit/experimentalProfessor.test.js` | `lib/__tests__/experimentalProfessor.test.js` |
| `tests/unit/finance/bankReconciliationHandler.test.js` | `lib/server/__tests__/bankReconciliationHandler.test.js` |
| `tests/unit/finance/bankReconciliationMatcher.payer.test.js` | `lib/server/__tests__/bankReconciliationMatcher.payer.test.js` |
| `tests/unit/finance/bankReconciliationMatcher.test.js` | `lib/server/__tests__/bankReconciliationMatcher.test.js` |
| `tests/unit/finance/bankReconciliationValidation.test.js` | `lib/server/__tests__/bankReconciliationValidation.test.js` |
| `tests/unit/finance/bankReconPendingPaymentHints.test.js` | `lib/server/__tests__/bankReconPendingPaymentHints.test.js` |
| `tests/unit/finance/bankStatementDedup.test.js` | `lib/server/__tests__/bankStatementDedup.test.js` |
| `tests/unit/finance/collectionQueueHandler.test.js` | `lib/server/__tests__/collectionQueueHandler.test.js` |
| `tests/unit/finance/computeCashFlowCascade.test.js` | `src/test/computeCashFlowCascade.test.js` |
| `tests/unit/finance/computeDfc.test.js` | `src/test/computeDfc.test.js` |
| `tests/unit/finance/computeDre.test.js` | `src/test/computeDre.test.js` |
| `tests/unit/finance/financeAccountCategories.test.js` | `src/test/financeAccountCategories.test.js` (fundido) |
| `tests/unit/finance/financeAccountFormRules.test.js` | `src/test/financeAccountFormRules.test.js` |
| `tests/unit/finance/financeCashFlowTaxonomy.test.js` | `src/test/financeCashFlowTaxonomy.test.js` |
| `tests/unit/finance/financeCategories.test.js` | `src/test/financeCategories.test.js` |
| `tests/unit/finance/financeChartSeedAccounts.test.js` | `src/test/financeChartSeedAccounts.test.js` |
| `tests/unit/finance/financeClosingData.test.js` | `lib/server/__tests__/financeClosingData.test.js` |
| `tests/unit/finance/financeDfcMapping.test.js` | `src/test/financeDfcMapping.test.js` |
| `tests/unit/finance/financeRecurrenceGuard.test.js` | `lib/server/__tests__/financeRecurrenceGuard.test.js` |
| `tests/unit/finance/financeRecurrenceInstance.test.js` | `lib/server/__tests__/financeRecurrenceInstance.test.js` |
| `tests/unit/finance/financeStatementDelta.test.js` | `src/test/financeStatementDelta.test.js` |
| `tests/unit/finance/financeStatementsExport.test.js` | `src/test/financeStatementsExport.test.js` |
| `tests/unit/finance/financeTxAggregate.test.js` | `lib/server/__tests__/financeTxAggregate.test.js` |
| `tests/unit/finance/financeTxDescriptionBackfill.test.js` | `lib/server/__tests__/financeTxDescriptionBackfill.test.js` |
| `tests/unit/finance/financeTxFields.test.js` | `lib/server/__tests__/financeTxFields.test.js` |
| `tests/unit/finance/financeTxHandlerRecurrenceSettle.test.js` | `lib/server/__tests__/financeTxHandlerRecurrenceSettle.test.js` |
| `tests/unit/finance/financeTxLeadEnrichment.test.js` | `lib/server/__tests__/financeTxLeadEnrichment.test.js` |
| `tests/unit/finance/financeTxReversalIntegrity.test.js` | `lib/server/__tests__/financeTxReversalIntegrity.test.js` |
| `tests/unit/finance/gblpCascadeJun2026.test.js` | `src/test/gblpCascadeJun2026.test.js` |
| `tests/unit/finance/importBankStatementHandler.test.js` | `lib/server/__tests__/importBankStatementHandler.test.js` |
| `tests/unit/finance/mensalidadesPaymentForm.test.js` | `src/test/mensalidadesPaymentForm.test.js` |
| `tests/unit/finance/montarLancamento.test.js` | `src/test/montarLancamento.test.js` |
| `tests/unit/finance/payablesHandler.test.js` | `lib/server/__tests__/payablesHandler.test.js` |
| `tests/unit/finance/paymentMethodCanonical.test.js` | `src/test/paymentMethodCanonical.test.js` |
| `tests/unit/finance/paymentMethodPlanFee.test.js` | `src/test/paymentMethodPlanFee.test.js` |
| `tests/unit/finance/renderCashFlowCascadePdf.test.js` | `lib/receipts/__tests__/renderCashFlowCascadePdf.test.js` |
| `tests/unit/handoffGuard.test.js` | `lib/__tests__/handoffGuard.test.js` |
| `tests/unit/helpers/conversationDetection.js` | `src/test/helpers/conversationDetection.js` |
| `tests/unit/inboxConversationState.test.js` | `src/test/inboxConversationState.test.js` |
| `tests/unit/lessonStaffRegister.test.js` | `lib/__tests__/lessonStaffRegister.test.js` |
| `tests/unit/products/cleanupDuplicateProductParents.test.js` | `lib/server/__tests__/cleanupDuplicateProductParents.test.js` |
| `tests/unit/renderLessonStaffReportPdf.test.js` | `lib/receipts/__tests__/renderLessonStaffReportPdf.test.js` |
| `tests/unit/reportsByStudentHandler.test.js` | `lib/server/__tests__/reportsByStudentHandler.test.js` |
| `tests/unit/sales/saleDescription.test.js` | `lib/server/__tests__/saleDescription.test.js` |
| `tests/unit/sales/saleFinancialTxDescriptionBackfill.test.js` | `lib/server/__tests__/saleFinancialTxDescriptionBackfill.test.js` |
| `tests/unit/staffRoster.test.js` | `lib/__tests__/staffRoster.test.js` |
