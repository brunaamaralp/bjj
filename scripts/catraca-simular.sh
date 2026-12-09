#!/usr/bin/env bash
# Simula a catraca Control iD contra um ambiente do Nave (homologação ou local).
#
# Uso (direto na origem, com o segredo):
#   BASE=https://www.navefit.com SECRET=<CATRACA_SECRET> MONITOR_TOKEN=<CATRACA_MONITOR_TOKEN> DEVICE_ID=<id> \
#     bash scripts/catraca-simular.sh
# Via Worker (o Worker adiciona o segredo; não passe SECRET):
#   BASE=http://catraca.navefit.com MONITOR_TOKEN=<token> DEVICE_ID=<id> bash scripts/catraca-simular.sh
#
# Passos: push vazio → (você enfileira um comando) → push com comando → result ok → evento Monitor.
set -euo pipefail
: "${BASE:?defina BASE}"
: "${DEVICE_ID:?defina DEVICE_ID}"
: "${MONITOR_TOKEN:?defina MONITOR_TOKEN}"
H=()
[ -n "${SECRET:-}" ] && H=(-H "X-Catraca-Secret: $SECRET")
UUID="sim-$(date +%s)"

echo "1) GET /push (esperado: 200 e corpo vazio se não houver fila)"
curl -sS -i "${H[@]}" "$BASE/push?deviceId=$DEVICE_ID&uuid=$UUID-a" | sed -n '1p;/^\r$/,$p'

echo
echo "   Enfileire um giro em outro terminal:"
echo "   node --env-file=.env scripts/catraca-enfileirar.mjs --catraca <catracaId> liberar-giro clockwise"
read -r -p "   Enter para continuar... " _

echo "2) GET /push (esperado: 200 com {verb, endpoint: execute_actions, body, contentType})"
curl -sS -i "${H[@]}" "$BASE/push?deviceId=$DEVICE_ID&uuid=$UUID-b" | sed -n '1p;/^\r$/,$p'

echo
echo "3) POST /result de sucesso (esperado: 200 vazio; comando vira concluido)"
curl -sS -i "${H[@]}" -X POST "$BASE/result?deviceId=$DEVICE_ID" \
  -H 'Content-Type: application/json' \
  -d "{\"uuid\":\"$UUID-b\",\"endpoint\":\"execute_actions\",\"response\":{}}" | sed -n '1p'

echo
echo "4) POST /result de erro com uuid desconhecido (esperado: 200; log result_uuid_desconhecido)"
curl -sS -i "${H[@]}" -X POST "$BASE/result?deviceId=$DEVICE_ID" \
  -H 'Content-Type: application/json' \
  -d '{"uuid":"nao-existe","endpoint":"execute_actions","error":"teste"}' | sed -n '1p'

echo
echo "5) Monitor catra_event (esperado: 200; documento em catraca_eventos)"
curl -sS -i "${H[@]}" -X POST "$BASE/api/catraca/notif/$MONITOR_TOKEN/catra_event" \
  -H 'Content-Type: application/json' \
  -d "{\"event\":{\"type\":7,\"name\":\"TURN LEFT\",\"time\":$(date +%s)},\"device_id\":$DEVICE_ID,\"time\":$(date +%s)}" | sed -n '1p'
