#!/usr/bin/env bash
# Simula a catraca Control iD contra um ambiente do Nave (homologação ou local).
#
# Uso:
#   BASE=https://<preview>.vercel.app TOKEN=<token> DEVICE_ID=<id> bash scripts/catraca-simular.sh
#   (local: BASE=http://localhost:4000 com `node server/index.js`)
#
# Passos: push vazio → (você enfileira um comando) → push com comando → result ok → evento Monitor.
set -euo pipefail
: "${BASE:?defina BASE}"
: "${TOKEN:?defina TOKEN}"
: "${DEVICE_ID:?defina DEVICE_ID}"
URL="$BASE/api/catraca/$TOKEN"
UUID="sim-$(date +%s)"

echo "1) GET /push (esperado: 200 e corpo vazio se não houver fila)"
curl -sS -i "$URL/push?deviceId=$DEVICE_ID&uuid=$UUID-a" | sed -n '1p;/^\r$/,$p'

echo
echo "   Enfileire um giro em outro terminal:"
echo "   node --env-file=.env scripts/catraca-enfileirar.mjs --catraca <catracaId> liberar-giro clockwise"
read -r -p "   Enter para continuar... " _

echo "2) GET /push (esperado: 200 com {verb, endpoint: execute_actions, body, contentType})"
curl -sS -i "$URL/push?deviceId=$DEVICE_ID&uuid=$UUID-b" | sed -n '1p;/^\r$/,$p'

echo
echo "3) POST /result de sucesso (esperado: 200 vazio; comando vira concluido)"
curl -sS -i -X POST "$URL/result?deviceId=$DEVICE_ID" \
  -H 'Content-Type: application/json' \
  -d "{\"uuid\":\"$UUID-b\",\"endpoint\":\"execute_actions\",\"response\":{}}" | sed -n '1p'

echo
echo "4) POST /result de erro com uuid desconhecido (esperado: 200; log result_uuid_desconhecido)"
curl -sS -i -X POST "$URL/result?deviceId=$DEVICE_ID" \
  -H 'Content-Type: application/json' \
  -d '{"uuid":"nao-existe","endpoint":"execute_actions","error":"teste"}' | sed -n '1p'

echo
echo "5) Monitor catra_event (esperado: 200; documento em catraca_eventos)"
NOW=$(date +%s)
curl -sS -i -X POST "$URL/notifications/catra_event" \
  -H 'Content-Type: application/json' \
  -d "{\"event\":{\"type\":7,\"name\":\"TURN LEFT\",\"time\":$NOW,\"uuid\":\"$UUID\"},\"access_event_id\":1,\"device_id\":$DEVICE_ID,\"time\":$NOW}" | sed -n '1p'

echo
echo "6) Monitor dao com access_log (esperado: 200)"
curl -sS -i -X POST "$URL/notifications/dao" \
  -H 'Content-Type: application/json' \
  -d "{\"object_changes\":[{\"object\":\"access_logs\",\"type\":\"inserted\",\"values\":{\"id\":\"1\",\"time\":\"$NOW\",\"event\":\"7\",\"device_id\":\"$DEVICE_ID\",\"user_id\":\"1\",\"portal_id\":\"1\"}}],\"device_id\":$DEVICE_ID}" | sed -n '1p'

echo
echo "7) Segurança: deviceId errado (esperado: 404)"
curl -sS -o /dev/null -w '%{http_code}\n' "$URL/push?deviceId=1&uuid=x"
