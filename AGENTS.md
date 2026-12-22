<!-- VERCEL BEST PRACTICES START -->
## Best practices for developing on Vercel

These defaults are optimized for AI coding agents (and humans) working on apps that deploy to Vercel.

- Treat Vercel Functions as stateless + ephemeral (no durable RAM/FS, no background daemons), use Blob or marketplace integrations for preserving state
- Edge Functions (standalone) are deprecated; prefer Vercel Functions
- Don't start new projects on Vercel KV/Postgres (both discontinued); use Marketplace Redis/Postgres instead
- Store secrets in Vercel Env Variables; not in git or `NEXT_PUBLIC_*`
- Provision Marketplace native integrations with `vercel integration add` (CI/agent-friendly)
- Sync env + project settings with `vercel env pull` / `vercel pull` when you need local/offline parity
- Use `waitUntil` for post-response work; avoid the deprecated Function `context` parameter
- Set Function regions near your primary data source; avoid cross-region DB/service roundtrips
- Tune Fluid Compute knobs (e.g., `maxDuration`, memory/CPU) for long I/O-heavy calls (LLMs, APIs)
- Use Runtime Cache for fast **regional** caching + tag invalidation (don't treat it as global KV)
- Use Cron Jobs for schedules; cron runs in UTC and triggers your production URL via HTTP GET
- **Vercel Hobby: máximo 12 Serverless Functions** em `/api/` — não criar arquivos `api/*.js` novos sem consolidar via `?route=` / `?hub=` em handlers existentes (`leads.js`, `finance.js`, `agent.js`, `reports.js`, `cron/reset-usage.js`, etc.). Exceção atual: `api/cron/automations-frequent.js` (12ª function) para fila `pending_automations` a cada 15 min.
- **Automações agendadas (`runAutomations`)**: sem mutex entre invocações paralelas (`automations-frequent` a cada 15 min + safety net diário). `sent=true` é gravado **após** envio Zapster OK (ou skip `no_recent_interaction`); sobreposição teórica pode duplicar envio — resolver em spec futuro se necessário.
- Use Vercel Blob for uploads/media; Use Edge Config for small, globally-read config
- If Enable Deployment Protection is enabled, use a bypass secret to directly access them
- Add OpenTelemetry via `@vercel/otel` on Node; don't expect OTEL support on the Edge runtime
- Enable Web Analytics + Speed Insights early
- Use AI Gateway for model routing, set AI_GATEWAY_API_KEY, using a model string (e.g. 'anthropic/claude-sonnet-4.6'), Gateway is already default in AI SDK
  needed. Always curl https://ai-gateway.vercel.sh/v1/models first; never trust model IDs from memory
- For durable agent loops or untrusted code: use Workflow (pause/resume/state) + Sandbox; use Vercel MCP for secure infra access
<!-- VERCEL BEST PRACTICES END -->

## Limite de Functions Vercel Hobby

O projeto usa o plano Hobby da Vercel, que permite no máximo 12 Serverless Functions (arquivos físicos em `/api/`).

**Status atual: 12/12 — limite esgotado.**

Inventory atual:

- `api/agent.js`
- `api/billing.js`
- `api/contracts.js`
- `api/conversations.js`
- `api/finance.js`
- `api/leads.js`
- `api/reports.js`
- `api/tasks.js`
- `api/webhooks.js`
- `api/whatsapp.js`
- `api/cron/reset-usage.js`
- `api/cron/automations-frequent.js`

### Regra obrigatória

Nenhum novo arquivo `.js` pode ser criado em `/api/` ou subpastas.

Novos endpoints devem obrigatoriamente usar um destes padrões:

1. `api/agent.js?route=<nome>` — para rotas de produto
2. `api/cron/reset-usage.js?action=<nome>` — para novos crons (adicionar rewrite em `vercel.json`)

Rewrites em `vercel.json` não contam como function adicional.  
Cron entries em `vercel.json` não contam como function adicional.  
Subpastas em `/api/` não contam como função separada se o arquivo pai já existe — verificar antes de criar.

### Consequência de violar esta regra

Deploy falha silenciosamente ou functions são truncadas sem aviso.

## Hospedagem alternativa (Netlify)

O mesmo código roda no Netlify via `netlify.toml`, `netlify/functions/` e `lib/hosting/` (rotas lidas do `vercel.json`, crons por dispatcher a cada 15 min). Novas rotas continuam só no `vercel.json`. Passo a passo, limitações (10 s por chamada no plano gratuito) e segredos: [docs/netlify.md](docs/netlify.md).

## Mensagens WhatsApp — armazenamento e gatilhos de migração

**Estado atual (não migrar por padrão):** histórico em `conversations.messages` (JSON string, **máx. 65.535 bytes** no schema Appwrite) + cache `messages_recent` (32.768 bytes). Sem coleção `conversation_messages` em produção. Mapa completo: [docs/data-model.md](docs/data-model.md) § Conversas.

**Mitigações já no código:** cap de **300** mensagens (`CONVERSATION_MESSAGES_STORE_MAX`), truncamento byte-aware em `conversationMessagesStoragePayload` (`lib/server/conversationMessages.js`), alinhamento do cap em `api/whatsapp.js`. Isso adia a migração estrutural; **não elimina** o teto de 65 KB por documento.

### Sintoma que parece bug (diagnóstico)

Falha intermitente de **write** na conversa (webhook, envio manual, agente) **sem** erro óbvio no Zapster/WhatsApp — mensagem chegou ao cliente mas não persiste, ou `updateDocument` falha / payload minimal cai no fallback.

**Causa provável:** JSON de `messages` excede **65.535 bytes** (ou uma única mensagem gigante não cabe mesmo após truncar as mais antigas). Não é race condition nem Appwrite “genérico” — é limite de atributo.

**Logs a buscar:** `messages_store_truncated`, `messages_store_oversized_single` (JSON em `console.warn` com `academy_id`, `phone_number`, `messages_removed`).

**Onde investigar:** `lib/server/conversationMessages.js`, `lib/server/conversationsStore.js` (`updateConversationWithMerge`), `lib/server/zapsterWebhook.js`, `api/whatsapp.js`.

### Gatilhos para priorizar migração → coleção `conversation_messages`

Abrir issue / spec quando **qualquer** condição abaixo for verdadeira (ou tendência clara em produção):

1. **65 KB** — logs `messages_store_oversized_single` ou writes falhando em threads verbosas (IA longa, mídia com URL grande no JSON, muitas msgs > ~250–300).
2. **Cap 300** — truncamento frequente de histórico (`messages_store_truncated` com `messages_removed` alto) em academias ativas.
3. **Contention** — merge perdido / duplicata por read-modify-write concorrente no blob (webhook + agente + reconcile).
4. **Produto** — busca, analytics ou retenção de histórico além do tail recente.
5. **Escala** — muitas academias com inbox ativo e custo/latência de parse do JSON no GET thread.

**Adiar migração** enquanto poucas academias, mitigações acima suficientes, e sem (1)–(3) em logs.

### Se migrar (restrições Hobby)

- **Não** criar `api/conversation-messages.js` (12/12 functions). Escrita/leitura em `api/conversations.js` e `api/whatsapp.js`; backfill via `scripts/*.mjs` ou `api/cron/reset-usage.js?action=…` + rewrite.
- Estratégia: dual-write → backfill → dual-read → cutover por flag; paginação `full:N` **não** reutilizável — reescrever cursor (Appwrite `cursorAfter`).
- Consolidar `agentRespond.js` (merge duplicado, cap 20 legado) com `conversationsStore.js` **no mesmo esforço**.

## Design system

Padrões de UI, tokens e componentes compartilhados: [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

## Jornadas do usuário

Índice: [docs/flows/README.md](docs/flows/README.md) · Template: [docs/flows/_template.md](docs/flows/_template.md) · Validação: [docs/flows/VALIDATION.md](docs/flows/VALIDATION.md)

Antes de auditar UX ou descrever comportamento de um módulo, consulte o fluxo correspondente em `docs/flows/`. Specs de feature ficam em `docs/superpowers/specs/` — **linkar**, não duplicar.

### Governança (manter docs atualizados)

Atualize `docs/flows/` **no mesmo PR** quando mudar:

- Rotas ou redirects (`src/App.jsx`, `src/components/routing/*`)
- Navegação (`src/lib/naviMenu.js`, sidebar/mobile)
- Jornada visível ao usuário em `src/pages/*` (novo passo, modal, filtro, handoff, matrícula)

No fluxo afetado: metadados, mapa de telas, checklist da Seção A; Seção B (demo) só se a narrativa mudou. Novo módulo → copiar `_template.md` e indexar no README.

Se código e checklist divergirem, corrigir o fluxo e registrar em `docs/flows/VALIDATION.md`. Rotas canônicas em `naviMenu.js` / `App.jsx`; aliases legados só em nota de rodapé.

Rule Cursor (gatilho em arquivos de rota/nav): `.cursor/rules/docs-user-flows.mdc`

## Feedback visual (toasts, banners, erros)

Ao adicionar alertas ou mensagens de erro, siga [docs/ux-feedback.md](docs/ux-feedback.md): use `useToast` para ações transitórias, `StatusBanner`/`ErrorBanner` para erros persistentes de página, `FieldError` em formulários e `ConfirmDialog` em vez de `window.confirm`.

## Menus dropdown

Novos menus flutuantes devem usar o primitivo em `src/components/shared/menu` e as classes `navi-menu__*` (tokens em `:root`). Ver [docs/dropdown-menus.md](docs/dropdown-menus.md).
