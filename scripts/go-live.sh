#!/usr/bin/env bash
# Starts everything needed for the public demo, in this terminal. Leave it open; Ctrl+C stops all.
#   1. backend (server.js) on :3000            - skipped if already running
#   2. phone USB bridges (phone-up.sh)
#   3. public proxy on :3001 (only the web app's routes)
#   4. Cloudflare quick tunnel -> :3001        - prints a https://*.trycloudflare.com URL
# Then point the Pages site at the new tunnel: ./scripts/deploy-pages.sh <tunnel-url>
set -u
cd "$(dirname "$0")/.."
LOG=/tmp/vena-live; mkdir -p "$LOG"
pids=()
cleanup() { echo; echo "stopping..."; for p in "${pids[@]}"; do kill "$p" 2>/dev/null; done; }
trap cleanup EXIT INT TERM

if curl -s -m 2 -o /dev/null http://127.0.0.1:3000/health; then
  echo "OK   backend already running on :3000"
else
  node --env-file-if-exists=.env.local --env-file-if-exists=.env server.js >"$LOG/server.log" 2>&1 & pids+=($!)
  for i in $(seq 1 20); do curl -s -m 2 -o /dev/null http://127.0.0.1:3000/health && break; sleep 1; done
  curl -s -m 2 -o /dev/null http://127.0.0.1:3000/health && echo "OK   backend started (log: $LOG/server.log)" || { echo "FAIL backend did not start, see $LOG/server.log"; exit 1; }
fi

./scripts/phone-up.sh || echo "WARN phone not ready: web works, real SMS will not until phone-up.sh passes"

node scripts/public-proxy.mjs >"$LOG/proxy.log" 2>&1 & pids+=($!)
sleep 1

cloudflared tunnel --no-autoupdate --url http://127.0.0.1:3001 >"$LOG/tunnel.log" 2>&1 & pids+=($!)
url=""
for i in $(seq 1 30); do url=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG/tunnel.log" | head -1); [ -n "$url" ] && break; sleep 1; done
[ -n "$url" ] && echo "OK   tunnel: $url" || { echo "FAIL tunnel did not start, see $LOG/tunnel.log"; exit 1; }
echo "$url" > "$LOG/tunnel-url"
echo
echo "If this tunnel URL is new, run in another terminal:  ./scripts/deploy-pages.sh $url"
echo "Leave this window open. Ctrl+C stops everything."
wait
