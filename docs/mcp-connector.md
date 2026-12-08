# Conector MCP do Nave (Claude)

Conector **somente leitura** que permite ao Claude consultar o CRM de uma academia: aulas experimentais, follow-ups pendentes e indicadores de conversão.

- Rota: `api/agent.js?route=mcp` (sem function nova — limite Hobby 12/12).
- URLs públicas (rewrites em `vercel.json`): `/api/mcp` (token no header) e `/api/mcp/<token>` (token no caminho).
- Transporte: MCP Streamable HTTP, sem estado, só `POST` com JSON-RPC (sem SSE). `GET` responde 405.
- Código: `lib/server/mcp/` (`mcpHandler.js`, `mcpAuth.js`, `mcpTools.js`) · testes em `lib/server/mcp/__tests__/`.

## Ferramentas

| Nome | O que devolve | Base |
|------|---------------|------|
| `resumo_experimentais` | Experimentais com data no período (padrão 7 dias): situação (agendada, compareceu, faltou, matriculado, não fechou), telefone, professor, responsável, taxas de comparecimento e matrícula pós-aula | `leads` + `students` |
| `followups_pendentes` | Quem precisa de retorno após a aula, por prioridade (crítico, esfriando, em dia), próxima ação do playbook e responsável | Mesma regra do painel Retornos (`src/lib/followupState.js`) + `lead_events` + playbook da academia |
| `indicadores_conversao` | Indicadores do funil no período (padrão 30 dias) × período anterior, série semanal/mensal, tempo médio do funil, por professor, churn | `aggregateLeadsReport` (tela Relatórios) |

Nenhuma ferramenta escreve no banco. As consultas sempre filtram pela academia ligada ao token.

## Variáveis de ambiente (Vercel)

| Variável | Obrigatória | Descrição |
|----------|-------------|-----------|
| `NAVE_MCP_TOKENS` | sim | JSON `{ "<token>": "<academyId>" }`. Token com 32+ caracteres. Sem a variável, toda chamada recebe 403. |
| `NAVE_MCP_TZ_OFFSET` | não | Fuso das datas (padrão `-03:00`). |
| `NAVE_APP_URL` | não | Ex.: `https://www.navefit.com`. Quando definida, cada pessoa vem com `link` para `/lead/<id>`. |

Também usa as variáveis Appwrite já existentes (`APPWRITE_API_KEY`, `VITE_APPWRITE_DATABASE_ID`, coleções `leads`, `students`, `academies`, `lead_events`).

## Como ligar para uma academia

1. Gere um token: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
2. Na Vercel, em **Settings → Environment Variables**, crie (ou edite) `NAVE_MCP_TOKENS` em Production com `{"<token>":"<academyId>"}` e faça redeploy. Variáveis novas só valem em deploys feitos depois de criadas.
3. No Claude, em **Configurações → Conectores → Adicionar conector personalizado**, use a URL `https://www.navefit.com/api/mcp/<token>`.
4. Teste pedindo ao Claude: "Quais follow-ups estão pendentes hoje?".

### Erro "Não foi possível fazer o registro no serviço de login"

O Claude mostra esse erro quando a URL não responde como um servidor MCP sem login (404, 401 ou página HTML) e ele tenta OAuth. Confira:

1. O PR com a rota `/api/mcp` está em produção (merge + deploy).
2. `NAVE_MCP_TOKENS` existe no ambiente **Production** e houve redeploy depois de criá-la.
3. O token da URL é exatamente o da variável (sem espaços, aspas ou `<>`).
4. Teste: `curl -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"ping"}' https://www.navefit.com/api/mcp/<token>` deve responder `{"jsonrpc":"2.0","id":1,"result":{}}`. 403 = token errado/variável ausente; 404 = rota não publicada.

Depois de corrigir, remova o conector no Claude e adicione de novo.

Para revogar, remova o token de `NAVE_MCP_TOKENS` e faça redeploy.

## Segurança

- O token dá leitura dos dados de leads/alunos daquela academia (nomes e telefones). Trate como senha: não comite, não mande em chat.
- Com o token no caminho da URL, ele pode aparecer em logs de requisição da Vercel. Se o cliente MCP aceitar header, prefira `/api/mcp` com `Authorization: Bearer <token>`.
- A comparação de tokens é feita por hash SHA-256 em tempo constante.
