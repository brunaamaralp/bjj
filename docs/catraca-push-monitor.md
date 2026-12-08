# Catraca Control iD (iDBlock) em modo Push + Monitor

A catraca fica na rede local da academia, sem IP público. Em vez de o Nave chamar a catraca
(caminho antigo, `lib/server/controlidService.js` + relay local), **a catraca chama o Nave**:

| Recurso | Quem chama | URL no Nave |
| --- | --- | --- |
| Push (busca comandos) | `GET` a cada `push_request_period` s | `/api/catraca/<token>/push?deviceId=&uuid=` |
| Resultado do comando | `POST` | `/api/catraca/<token>/result?deviceId=` |
| Monitor (eventos) | `POST` | `/api/catraca/<token>/notifications/<tipo>` |

Rewrites em `vercel.json` → `api/agent.js?route=catraca_push|catraca_result|catraca_monitor`
(sem function nova, limite Hobby 12/12). Lógica em:

- `lib/catracaPush.js`: regras puras (formato da resposta, timeout, parse de result e de eventos)
- `lib/server/catracaHandlers.js`: endpoints
- `lib/server/catracaStore.js`: Appwrite
- `lib/server/catracaCommands.js`: fila (`liberarGiro`, `cadastrarUsuario`, `bloquearUsuario`,
  `desbloquearUsuario`, `cadastrarCartao`, `removerUsuario`)

## Dados (coleções Appwrite)

O Appwrite não tem migrations: as "tabelas" são coleções criadas por
`scripts/provision-catraca-schema.mjs` (idempotente, aceita `--dry-run`). Nenhuma coleção tem
permissão de usuário; só o servidor (API key) lê e grava.

- `catracas`: `academy_id`, `device_id` (string, int64), `nome`, `local`, `ultimo_contato`, `token_hash`, `ativo`
- `catraca_comandos`: `academy_id`, `catraca_id`, `uuid`, `transaction_id`, `verb`, `endpoint`, `body`,
  `content_type`, `query_string`, `status` (`pendente`/`enviado`/`concluido`/`erro`), `resposta`,
  `tentativas`, `enviado_em`, `concluido_em`, `origem` (+ `$createdAt`/`$updatedAt`)
- `catraca_eventos`: `academy_id`, `catraca_id`, `device_id`, `tipo`, `evento`, `user_id`, `ocorrido_em`, `payload` (bruto)

## Regras

- **Push**: atualiza `ultimo_contato` (no máximo 1 gravação a cada 30 s), devolve comandos `enviado`
  vencidos para a fila, entrega o próximo `pendente` e marca `enviado` com o `uuid` da catraca.
  Sem comando → `200` com corpo vazio.
- **Result**: localiza pelo `uuid` (e `transactionid` em lote) dentro da própria catraca; `response`
  → `concluido`, `error` → `erro`. Resposta vazia.
- **Timeout**: `enviado` sem result há mais de `CATRACA_RESULT_TIMEOUT_SEC` (120) volta a `pendente`;
  depois de `CATRACA_MAX_TENTATIVAS` (3) envios vira `erro` com `{"erro":"timeout"}`. Sem cron: roda a
  cada `/push` da catraca.
- **Lote**: `CATRACA_PUSH_BATCH_MAX` (padrão 1 = comando simples). Acima de 1 usa `transactions`.
- **Monitor**: grava o payload bruto e responde `200`. `dao` gera um evento por `object_changes`.
  `device_is_alive` só atualiza `ultimo_contato` (chega a cada 30 s). Falha de gravação responde 200
  mesmo assim e registra `monitor_falhou` no log.

## Segurança

- Token aleatório de 64 hex por catraca, na URL. No banco fica só o SHA-256 (`token_hash`, índice único).
- O `deviceId` recebido precisa ser o cadastrado. Token ou deviceId errado → `404` sem corpo.
- Cada consulta filtra por `catraca_id`, então uma catraca nunca vê comandos ou dados de outra academia.
- Logs JSON com `scope: "catraca"` (`push_entregue`, `comando_concluido`, `comando_erro`,
  `comando_reenfileirado`, `token_desconhecido`, `device_id_divergente`, ...). O token nunca é logado.
- Para revogar: `ativo = false` no documento da catraca, ou gere outro token.

## Passo a passo

1. Provisionar coleções: `node --env-file=.env scripts/provision-catraca-schema.mjs --dry-run`, depois sem `--dry-run`.
2. Cadastrar a catraca e gerar o token:
   `node --env-file=.env scripts/catraca-cadastrar.mjs --academy <academyId> --device-id <id> --nome "Recepção"`
3. Num PC na rede da catraca: `node scripts/catraca-configurar.mjs --ip <IP> --url https://www.navefit.com --token <token>`
   (faz backup, mostra o diff e pede "sim").
4. Enfileirar comandos: `node --env-file=.env scripts/catraca-enfileirar.mjs --catraca <id> liberar-giro clockwise`

## Simulação sem catraca

- Automatizado: `npx vitest run lib/server/__tests__/catracaHandlers.test.js`
- Contra homologação/local: `BASE=<url> TOKEN=<token> DEVICE_ID=<id> bash scripts/catraca-simular.sh`

## Roteiro com a catraca real

1. Provisionar as coleções e cadastrar a catraca (passos 1 e 2) no ambiente escolhido.
2. Rodar o script de configuração (passo 3). Guardar o arquivo `catraca-backup-*.json`.
3. **Último contato**: em até ~1 min, `catracas.ultimo_contato` deve mudar. Nos logs da Vercel não deve
   aparecer `token_desconhecido` nem `device_id_divergente`.
4. **Giro**: `catraca-enfileirar.mjs ... liberar-giro clockwise`. Em até `push_request_period` s a
   catraca libera o giro; o log mostra `push_entregue`.
5. **Resultado**: `catraca-enfileirar.mjs --comando <id>` deve mostrar `concluido`.
6. Passar pela catraca. **Monitor**: deve surgir em `catraca_eventos` um `catra_event` (`TURN LEFT` ou
   `TURN RIGHT`) e, num acesso identificado, um `dao` com `access_logs:<código>`.
7. Se algo falhar, reaplicar o backup com `set_configuration` e verificar o item "Em aberto" abaixo.

## Em aberto (não confirmado na documentação)

- Se a catraca anexa `/push` e `/result` ao `push_remote_address` (o exemplo do iDCloud,
  `https://push.idsecure.com.br/api`, sugere que sim). Se não, use `--push-address`.
- Se o Monitor fala **HTTPS** na porta 443. A doc só mostra HTTP. A Vercel redireciona HTTP para HTTPS
  (308) e a catraca provavelmente não segue o redirect com POST.
- Em qual requisição chega `transactions_results` (por isso o lote fica desligado por padrão).
- Se `users.end_time` no passado bloqueia no iDBlock (`bloquearUsuario`). A alternativa documentada é
  uma `access_rule` com `type: 0`.
- Se `cards.id` pode ser omitido no `create_objects`, e como enviar `cards.value` acima de 2^53.
- Se `destroy_objects` de `users` apaga em cascata `cards`/`user_groups`.
