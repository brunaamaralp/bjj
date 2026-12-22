# Hospedagem alternativa no Netlify

O Nave foi feito para a Vercel. Este documento descreve como rodar o mesmo
código no Netlify, sem mudar os handlers da API. A Vercel continua funcionando
com o `vercel.json`; os arquivos do Netlify não interferem nela.

## Como funciona

| Vercel | Netlify |
|---|---|
| `vite build` + `next build` | Só `vite build` (o app em produção é o Vite; `next build` não é usado) |
| 12 functions em `api/*.js` | 1 function: `netlify/functions/api.mjs`, que importa os 12 handlers |
| `rewrites` do `vercel.json` | Lidos em tempo de execução por `lib/hosting/vercelRewrites.js` (o `vercel.json` continua sendo a fonte única das rotas) |
| `req`/`res` estilo Node da Vercel | Adaptados de `Request`/`Response` por `lib/hosting/nodeReqRes.js` |
| `crons` do `vercel.json` | `netlify/functions/cron-dispatcher.mjs`, agendada a cada 15 min, chama os mesmos endpoints com `Authorization: Bearer CRON_SECRET` |
| `waitUntil` de `@vercel/functions` | Redirecionado para `context.waitUntil` do Netlify |
| `VERCEL_URL` | Preenchida a partir de `URL` do Netlify |

Ao adicionar rota nova: continue colocando o rewrite no `vercel.json`. O
Netlify passa a atender a rota automaticamente. Rotas fora de `/api/*`,
`/push`, `/result` e `/v1/webhooks/*` precisam entrar também em `config.path`
de `netlify/functions/api.mjs`.

## Limitações conhecidas

- **Tempo por chamada:** no plano gratuito do Netlify cada chamada à API tem no
  máximo **10 segundos** (na Vercel algumas rotas tinham 60). Relatórios pesados,
  conciliação e algumas rotinas agendadas podem estourar. No plano pago dá para
  pedir ao suporte do Netlify até 26 segundos.
- **PDF de contrato:** na Vercel o PDF do contrato é gerado com Chromium (fiel ao
  HTML). No Netlify o Chromium não cabe no limite de tamanho da function, então
  o código usa o gerador `pdfkit` (mais simples, sem o layout exato do HTML).
- **Vercel Analytics / Speed Insights:** não coletam dados fora da Vercel.
- **Crons:** rodam em janelas de 15 minutos (todos os horários do `vercel.json`
  são múltiplos de 15, então os horários batem).

## Passo a passo

1. **Criar o site:** em app.netlify.com, *Add new site > Import an existing
   project > GitHub*, escolha o repositório `brunaamaralp/bjj` e a branch.
   O `netlify.toml` já define build, pasta publicada e functions.
2. **Variáveis não secretas:** *Site configuration > Environment variables >
   Import from a .env file* e cole o arquivo `netlify-variaveis.env` (IDs do
   Appwrite, endereço do app, módulos ligados). Ele não fica no repositório.
3. **Segredos:** cadastre um a um (seção abaixo). Marque como *secret*.
4. **Deploy:** *Deploys > Trigger deploy*. Teste pelo endereço `*.netlify.app`
   antes de mexer no domínio: login, alunos, financeiro, estoque, inbox.
5. **Domínio:** *Domain management > Add a domain* → `www.navefit.com` e
   `navefit.com`. No painel do registrador/DNS, troque os registros que hoje
   apontam para a Vercel pelos que o Netlify mostrar. O HTTPS é emitido
   automaticamente. Como o domínio é o mesmo, os webhooks (Zapster, Asaas,
   PagBank, Autentique) e as catracas continuam apontando para o lugar certo.
6. **Appwrite:** em *Auth > Platforms* do projeto, confira se o domínio de
   produção e o `*.netlify.app` estão liberados (Web platform).

## Segredos

Sem acesso à Vercel, os valores antigos não podem ser lidos de lá. Antes de
gerar valores novos, procure os originais em um `.env` local, gerenciador de
senhas ou outra máquina com `vercel env pull`.

**Precisam ser os valores originais** (dados já gravados dependem deles):

| Variável | Por quê |
|---|---|
| `PAGBANK_ENCRYPTION_KEY` | Criptografa credenciais do PagBank salvas no banco |
| `AUTENTIQUE_ENCRYPTION_KEY` | Criptografa o token do Autentique salvo no banco (se não existir, o código usa `CONTROLID_ENCRYPTION_KEY`) |
| `CONTROLID_ENCRYPTION_KEY` | Criptografa senhas das catracas Control iD salvas no banco |

Se uma dessas for perdida, a integração correspondente precisa ser
reconfigurada na tela do Nave depois de definir uma chave nova.

**Podem ser trocados**, mas exigem atualizar o outro lado:

| Variável | Onde atualizar se mudar |
|---|---|
| `APPWRITE_API_KEY` | Criar chave nova no console do Appwrite (*Overview > API keys*) com acesso a Databases, Storage, Users e Functions |
| `ZAPSTER_API_TOKEN` / `ZAPSTER_TOKEN` | Painel da Zapster |
| `ZAPSTER_WEBHOOK_TOKEN` | Webhook configurado na Zapster |
| `ASAAS_API_KEY`, `ASAAS_WEBHOOK_SECRET` | Painel do Asaas (chave de API e token do webhook) |
| `AUTENTIQUE_WEBHOOK_SECRET` | Webhook no Autentique |
| `CATRACA_SECRET`, `CATRACA_MONITOR_TOKEN` | Configuração das catracas |
| `CONTROLID_RELAY_SECRET` (+ `CONTROLID_RELAY_URL`) | Relay da Control iD |
| `ANTHROPIC_API_KEY` | console.anthropic.com |
| `NAVE_MCP_TOKENS` | Clientes MCP que usam o Nave |

**Podem ser gerados de novo** (efeito: links/sessões antigos param de valer):
`CRON_SECRET`, `INTERNAL_API_SECRET`, `JWT_SECRET`, `PAGBANK_PORTAL_JWT_SECRET`,
`ENROLLMENT_LINK_SECRET`, `PUBLIC_ENROLLMENT_SECRET`.
Para gerar: `openssl rand -hex 32`.

Outras variáveis opcionais (ajustes de cache, limites, flags) têm valor padrão
no código; a lista completa está em `.env.example`.

## Conferir depois do deploy

- *Functions > api*: logs das chamadas à API.
- *Functions > cron-dispatcher*: a cada 15 min registra `cron_dispatcher_run`
  com o status de cada rotina chamada.
- Um `401` em `/api/cron/...` no log do dispatcher indica `CRON_SECRET`
  diferente entre as duas functions (é a mesma variável; confira se foi salva
  para todos os contextos de deploy).
