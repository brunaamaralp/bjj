# Catraca Control iD (iDBlock) em modo Push + Monitor

A catraca fica na rede local da academia, atrás do roteador e sem IP público. Em vez de o Nave chamar a
catraca (modo **relay**, `lib/server/controlidService.js` + relay local), **a catraca chama o Nave**
(modo **push**).

```
catraca ──HTTP:80──▶ catraca.navefit.com (Cloudflare Worker) ──HTTPS──▶ www.navefit.com (Vercel)
                       + X-Catraca-Secret                              api/agent.js?route=catraca_*
```

A catraca não tem confirmação de que fale HTTPS nem de que siga o 308 da Vercel. Por isso o Worker
recebe por HTTP e repassa por HTTPS.

| Recurso | Quem chama | URL | Rewrite |
| --- | --- | --- | --- |
| Push (busca comandos) | `GET` a cada `push_request_period` s | `/push?deviceId=&uuid=` (também `/api/catraca/push`) | `route=catraca_push` |
| Resultado do comando | `POST` | `/result?deviceId=` (também `/api/catraca/result`) | `route=catraca_result` |
| Monitor (eventos) | `POST` | `/api/catraca/notif/<CATRACA_MONITOR_TOKEN>/<evento>` | `route=catraca_monitor` |

Sem function nova (limite Hobby 12/12): os rewrites em `vercel.json` ficam antes do fallback da SPA. As
rotas da catraca não usam JWT; a autenticação é feita pelo segredo descrito abaixo.

Código:

- `lib/catracaPush.js`: regras puras (formato da resposta, timeout, parse de result e de eventos, segredo)
- `lib/server/catracaHandlers.js`: endpoints
- `lib/server/catracaStore.js`: Appwrite
- `lib/server/catracaCommands.js`: fila (`liberarGiro`, `cadastrarAluno`, `bloquearAluno`,
  `desbloquearAluno`, `cadastrarCartao`, `removerAluno`)
- `lib/catracaAcesso.js` + `lib/server/catracaAccessSync.js`: regra de bloqueio por situação do aluno
- `cloudflare/catraca-worker.js`: ponte HTTP → HTTPS
- `scripts/catraca-configurar.bat` / `catraca-restaurar.bat`: configuração da catraca (Windows, cmd + curl)

## Modo da academia: `push` × `relay`

`academies.settings.controlid.modo` = `"relay"` (padrão) | `"push"`. Cada caminho só funciona no seu modo:

- **relay**: `configWithPlainPassword` devolve `configured: true` e tudo continua como antes.
- **push**: `configWithPlainPassword` devolve `configured: false` (`push_mode: true`), então as rotas
  `/api/control-id/*` e o bloqueio legado (`controlidOverdueAccess`, trancamento) não falam com a catraca.
  Os handlers da catraca só entregam comandos e só gravam eventos de catracas de academias em modo push.

Campos do modo push em `settings.controlid`: `push_bloqueio_metodo` (`end_time` | `user_groups`) e
`push_group_id` (grupo de acesso na catraca, usado pelo método `user_groups`).

## Dados (coleções Appwrite)

`scripts/provision-catraca-schema.mjs` (idempotente; `--dry-run`, `--drop-legacy`). Nenhuma coleção tem
permissão de usuário: só o servidor (API key) lê e grava.

- `catracas`: `device_id` (único), `academy_id` (vazio enquanto pendente), `nome`, `local`,
  `status` (`pendente`/`ativa`), `ultimo_contato`
- `catraca_comandos`: `academy_id`, `catraca_id`, `user_id`, `uuid`, `transaction_id`, `verb`, `endpoint`,
  `body`, `content_type`, `query_string`, `status` (`pendente`/`enviado`/`concluido`/`erro`), `resposta`,
  `tentativas`, `enviado_em`, `concluido_em`, `origem` (+ `$createdAt`/`$updatedAt`)
- `catraca_eventos`: `academy_id`, `catraca_id`, `device_id`, `tipo`, `evento`, `user_id`, `ocorrido_em`, `payload` (bruto)

**Migração da versão anterior** (token na URL): o script torna `academy_id`/`token_hash` opcionais e cria
`status`, `user_id` e os índices novos. Com `--drop-legacy`, apaga `token_hash`, `ativo`, `idx_token_hash`
e `idx_academy_device`.

## Regras

- **Push**: atualiza `ultimo_contato` (no máximo 1 gravação a cada `CATRACA_CONTATO_THROTTLE_SEC`, padrão 30;
  use 0 só em teste), devolve comandos `enviado` vencidos para a fila, entrega o próximo `pendente` e marca
  `enviado` com o `uuid` da catraca. Sem comando → `200` com corpo vazio.
- **Result**: localiza pelo `uuid` (corpo ou query string; `transactionid` em lote) dentro da própria
  catraca; `response` → `concluido`, `error` → `erro`. Resposta vazia. Na iDBlock real o `/result` chegou
  **sem `uuid` no corpo**: sem uuid reconhecível, fecha o único comando `enviado` da catraca (log
  `result_sem_uuid_fallback`, com os nomes dos campos recebidos). Com mais de um `enviado`, não fecha nada.
- **Horário dos eventos**: a catraca manda `time` como hora local marcada como UTC. O Nave converte com
  `CATRACA_DEVICE_UTC_OFFSET_MIN` (padrão -180, Brasília). Mantenha o relógio da catraca certo (NTP).
- **Timeout**: `enviado` sem result há mais de `CATRACA_RESULT_TIMEOUT_SEC` (120) volta a `pendente`; depois
  de `CATRACA_MAX_TENTATIVAS` (3) envios vira `erro` com `{"erro":"timeout"}`. Sem cron: roda a cada `/push`.
- **Lote**: `CATRACA_PUSH_BATCH_MAX` (padrão 1 = comando simples). Acima de 1 usa `transactions`.
- **Monitor**: grava o payload bruto e responde `200`. `dao` gera um evento por `object_changes`.
  `device_is_alive` só atualiza `ultimo_contato`. Falha de gravação responde 200 mesmo assim e registra
  `monitor_falhou` no log.

## Segurança

O Worker adiciona `X-Catraca-Secret` em **toda** requisição que passa por ele. Logo, o segredo protege a
origem (`www.navefit.com`), mas não protege contra quem chama `catraca.navefit.com`. Camadas:

1. `X-Catraca-Secret` = `CATRACA_SECRET` (comparação em tempo constante). Sem a env, nada passa. Falha → `401`.
2. Monitor: token do caminho = `CATRACA_MONITOR_TOKEN`. Falha → `404`.
3. `deviceId` precisa ser de uma catraca `ativa`, ligada a uma academia em modo `push`.
   - `/push` com deviceId desconhecido cria registro `pendente` (sem academia), até `CATRACA_PENDENTES_MAX`
     (padrão 20). Depois disso, não cria mais nada (log `pendentes_limite`).
   - Catraca pendente **nunca** recebe comando.
   - Monitor de catraca pendente ou desconhecida: log e `200`, sem gravar o evento (e sem criar pendente).
4. Worker: allowlist opcional `ALLOWED_IPS` (lida do `CF-Connecting-IP`). Só repassa `/push`, `/result` e
   `/api/catraca/*`.

Cada consulta filtra por `catraca_id`: uma catraca nunca vê dados de outra academia. Logs JSON com
`scope: "catraca"` (`push_entregue`, `comando_concluido`, `comando_erro`, `comando_reenfileirado`,
`secret_invalido`, `device_id_desconhecido`, `catraca_pendente_criada`, `catraca_nao_ativa`,
`academia_fora_do_modo_push`, `monitor_token_invalido`, ...). Segredos nunca vão para o log.
Atenção: o token do Monitor faz parte da URL, então aparece no log de requisições da Vercel e da Cloudflare.

## Regra de bloqueio do aluno (modo push)

Bloquear quando **qualquer** condição valer; desbloquear quando nenhuma valer:

- aluno inativo (`student_status = inactive`)
- plano congelado (`freeze_status = active`, `freeze_start <= hoje < freeze_end`; sem `freeze_end` = indeterminado)
- inadimplente (`overdue = true`) em academia com `block_overdue_access` ligado

Método: `end_time` no passado (principal; desbloqueio = `end_time: 0`) ou, com
`push_bloqueio_metodo = "user_groups"`, remover/recolocar o aluno no grupo `push_group_id`. Só atua em
alunos com `controlid_user_id`. Enfileira em todas as catracas `ativa` da academia, sem duplicar comando
pendente igual.

Gatilhos: mudança de `overdue` (pagamento, PagBank, cron de cobrança → `scheduleControlIdOverdueReconcile`),
trancamento que já começou, destrancamento (manual e cron), trancamento agendado no dia do início (cron
plan-freeze) e desligamento do aluno.

> **Antes de ligar em produção**, rode o passo "Teste do end_time" do roteiro abaixo.

## Presença, liberação pela tela e vínculo de alunos (modo push)

- **Presença:** cada `access_logs` com `event = 7` (acesso concedido) e `user_id > 0` que chega pelo Monitor
  vira presença em `attendance`, com a mesma regra do relay (inadimplência, cooldown, aula). O processamento
  roda depois da resposta à catraca (`waitUntil`). `device_log_id = push:<deviceId>:<id do log>` evita duplicar.
  O aluno é achado por `controlid_user_id` ou `device_id` (campo legado). Log: `presenca_processada`.
- **Painel da recepção / toasts:** `GET /api/control-id/monitor` no modo push devolve as presenças gravadas
  pela catraca nos últimos 30 s (não chama mais o relay).
- **Liberar pela tela:** `POST /api/control-id/release` no modo push enfileira `liberarGiro` em cada catraca
  ativa da academia. Sentido: `settings.controlid.push_sentido_liberacao` (`clockwise` | `anticlockwise` |
  `both`, padrão `both`).
- **Vínculo:** alunos cadastrados direto na catraca têm ids curtos (1, 2, 3…) sem ligação com o Nave.
  `scripts/catraca-vincular-alunos.mjs` pede a lista à catraca (`load_objects` users) e cruza pelo nome:
  exato, abreviado (nome + sobrenome contidos) ou só primeiro nome (exige `--confirmar-primeiro-nome`).
  Sem `--aplicar` não grava nada. Casos ambíguos: `--manual <studentId>=<userId>`. Um 2º cadastro da
  mesma pessoa vai em `device_id`.

Códigos de `access_logs.event` observados na iDBlock (TODO: confirmar na doc): 7 = acesso concedido,
10 = liberação remota, 13 = desistência do giro.

## Cloudflare Worker (passo a passo)

1. **Worker**: Cloudflare → Workers & Pages → Create → Worker `catraca-nave`. Cole
   `cloudflare/catraca-worker.js` e faça o deploy.
2. **Variáveis** (Worker → Settings → Variables and Secrets):
   - `CATRACA_SECRET` (tipo **Secret**): mesmo valor da env `CATRACA_SECRET` na Vercel.
   - `ALLOWED_IPS` (Text, opcional): IP público da academia. Vazio = libera tudo.
3. **DNS** (zona `navefit.com` → DNS → Records): `AAAA`, nome `catraca`, conteúdo `100::`, **Proxied** (nuvem laranja).
4. **Rota** (Worker → Settings → Domains & Routes → Add route): `catraca.navefit.com/*`, zona `navefit.com`.
5. **HTTP sem redirect**: a catraca chama `http://`. Se `curl -i http://catraca.navefit.com/push` devolver
   `301`/`308`, crie uma Configuration Rule (Rules → Configuration Rules): *Hostname equals
   `catraca.navefit.com`* → **Automatic HTTPS Rewrites: Off** e **Always Use HTTPS: Off**. Se a zona tiver
   HSTS com `includeSubDomains`, isso não afeta a catraca (HSTS só vale para navegador).
6. Se o WAF ou o Bot Fight Mode desafiar a catraca (resposta HTML/403), crie uma regra de exceção (WAF →
   Custom rules → Skip) para `catraca.navefit.com`.

Custo: com período de 15 s, são ~5.800 `/push` por dia por catraca, mais ~1.440 `device_is_alive` (60 s).
O plano grátis de Workers permite 100 mil requisições por dia.

## Passo a passo de implantação

1. Envs na Vercel: `CATRACA_SECRET`, `CATRACA_MONITOR_TOKEN` (e, só no teste, `CATRACA_CONTATO_THROTTLE_SEC=0`).
2. Coleções: `npm run provision:catraca -- --dry-run`, depois sem `--dry-run`.
3. Worker e DNS (seção acima).
4. Na academia: `scripts\catraca-configurar.bat <IP> "<SENHA>" <CATRACA_MONITOR_TOKEN> 5`.
5. Em até 5 s, a catraca aparece como `pendente`: `node --env-file=.env scripts/catraca-aprovar.mjs --listar`.
6. Aprovar: `node --env-file=.env scripts/catraca-aprovar.mjs --device-id <id> --academy <academyId> --nome "Recepção" --modo-push`.

## Testes

- Automatizados: `npx vitest run lib/server/__tests__/catraca*.test.js lib/__tests__/controlidSettings.test.js`
- Bash: `scripts/catraca-simular.sh` (ver cabeçalho).

### curl no Windows (cmd), depois do deploy

Substitua `SEGREDO`, `TOKEN` e `DEVICE`. No cmd, as aspas internas do JSON são escapadas com `\"`.

Direto na origem (`https://www.navefit.com`, com o segredo):

```bat
curl -i -H "X-Catraca-Secret: SEGREDO" "https://www.navefit.com/push?deviceId=DEVICE&uuid=teste-1"
curl -i "https://www.navefit.com/push?deviceId=DEVICE&uuid=teste-1"
curl -i -X POST -H "X-Catraca-Secret: SEGREDO" -H "Content-Type: application/json" -d "{\"uuid\":\"teste-1\",\"endpoint\":\"execute_actions\",\"response\":{}}" "https://www.navefit.com/result?deviceId=DEVICE"
curl -i -X POST -H "X-Catraca-Secret: SEGREDO" -H "Content-Type: application/json" -d "{\"device_id\":DEVICE,\"event\":{\"type\":7,\"name\":\"TURN LEFT\",\"time\":1765000000},\"time\":1765000000}" "https://www.navefit.com/api/catraca/notif/TOKEN/catra_event"
```

Esperado, na ordem: `200` com corpo vazio (ou o comando), `401`, `200` vazio, `200` vazio.

Via Worker (`http://catraca.navefit.com`, sem o segredo, porque o Worker o adiciona):

```bat
curl -i "http://catraca.navefit.com/push?deviceId=DEVICE&uuid=teste-2"
curl -i -X POST -H "Content-Type: application/json" -d "{\"uuid\":\"teste-2\",\"endpoint\":\"execute_actions\",\"response\":{}}" "http://catraca.navefit.com/result?deviceId=DEVICE"
curl -i -X POST -H "Content-Type: application/json" -d "{\"device_id\":DEVICE,\"time\":1765000000}" "http://catraca.navefit.com/api/catraca/notif/TOKEN/device_is_alive"
curl -i "http://catraca.navefit.com/api/leads"
```

Esperado: `200`, `200`, `200` e `404` (caminho fora da catraca). Se o primeiro vier `301`/`308`, veja o passo 5
do Worker. O `/push` não pode devolver HTML (`index.html`).

### Roteiro com a catraca real

1. **Configurar**: rodar o `.bat` com período 5 (passo 4 da implantação). Guardar o `catraca-backup-*.json`.
2. **Aprovar** (passos 5 e 6).
3. **Último contato**: com `CATRACA_CONTATO_THROTTLE_SEC=0`, `catraca-aprovar.mjs --listar` mostra
   `ultimo_contato` mudando a cada ~5 s. Nos logs da Vercel não deve aparecer `secret_invalido` nem
   `academia_fora_do_modo_push`.
4. **Giro**: `node --env-file=.env scripts/catraca-enfileirar.mjs --catraca <catracaId> liberar-giro clockwise`.
   Em até 5 s a catraca libera; o log mostra `push_entregue`.
5. **Resultado**: `catraca-enfileirar.mjs --comando <comandoId>` deve mostrar `concluido`.
6. **Evento**: passar pela catraca. Em `catraca_eventos` deve surgir um `catra_event` (`TURN LEFT`/`TURN RIGHT`)
   e, num acesso identificado, um `dao` com `access_logs:<código>`.
7. **Teste do end_time** (obrigatório antes de ligar o bloqueio automático):
   1. Escolha um usuário de teste que já passa na catraca (`<uid>`).
   2. `catraca-enfileirar.mjs --catraca <id> bloquear-aluno <uid>` e confira `concluido`.
   3. O usuário tenta passar: **deve ser negado**. Confira o `dao`/`access_logs` gerado.
   4. `catraca-enfileirar.mjs --catraca <id> desbloquear-aluno <uid>` → o usuário volta a passar.
   5. Se o passo 3 **não** negar: defina um grupo de acesso na catraca, cadastre o usuário nele e repita com
      `bloquear-aluno <uid> user_groups <groupId>` / `desbloquear-aluno <uid> user_groups <groupId>`. Se funcionar,
      grave `push_bloqueio_metodo: "user_groups"` e `push_group_id: <groupId>` em `settings.controlid` da academia.
8. **Produção**: rodar de novo o `.bat` com período 15 e remover `CATRACA_CONTATO_THROTTLE_SEC` (volta a 30 s).
9. Se algo falhar: `scripts\catraca-restaurar.bat <IP> "<SENHA>" <arquivo-de-backup>` e `catraca-aprovar.mjs --device-id <id> --desativar`.

## Em aberto (não confirmado na documentação)

O site da documentação da Control iD não estava acessível do ambiente onde esta versão foi escrita.
Os pontos abaixo seguem o contrato informado e as notas da versão anterior; estão marcados com
`TODO: confirmar na doc` no código.

- Se `users.end_time` no passado bloqueia no iDBlock e se `end_time: 0` desliga a validade (roteiro, passo 7).
- Corpo de `create_objects`/`destroy_objects` para `user_groups`.
- Onde vem o `uuid` no `POST /result` (corpo chegou sem ele; ver log `result_sem_uuid_fallback`).
- Se todos os eventos do Monitor trazem `device_id` no corpo (sem ele, o evento é ignorado com log `monitor_sem_device_id`).
- Em qual requisição chega `transactions_results` (por isso o lote fica desligado por padrão).
- Se `cards.id` pode ser omitido no `create_objects`, e como enviar `cards.value` acima de 2^53.
- Se `destroy_objects` de `users` apaga em cascata `cards`/`user_groups`.
- Se `push_remote_address` aceita `host:porta` sem esquema (o `.bat` grava `catraca.navefit.com:80`).
