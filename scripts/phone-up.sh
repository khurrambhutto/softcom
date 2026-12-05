#!/usr/bin/env bash
# Re-create the USB bridges to the SMS Gateway phone (they drop on replug/reboot).
#   laptop:8080 -> phone:8080  (gateway API)
#   phone:3000  -> laptop:3000 (backend webhook)
# Optional: set GATEWAY_USER/GATEWAY_PASS (or have them in .env) to also check API auth.
set -u
cd "$(dirname "$0")/.."
fail=0
ok()  { echo "OK   $1"; }
bad() { echo "FAIL $1"; fail=1; }

command -v adb >/dev/null && ok "adb installed" || { bad "adb not installed"; exit 1; }

state=$(adb get-state 2>/dev/null)
if [ "$state" = "device" ]; then ok "phone connected ($(adb get-serialno))"
else bad "phone not connected/authorized (state: ${state:-none}) - check cable, USB debugging, 'Allow' prompt"; exit 1; fi

adb forward tcp:8080 tcp:8080 >/dev/null 2>&1 && ok "forward laptop:8080 -> phone:8080" || bad "adb forward 8080"
adb reverse tcp:3000 tcp:3000 >/dev/null 2>&1 && ok "reverse phone:3000 -> laptop:3000" || bad "adb reverse 3000"

# Gateway API reachable? (401 without auth still means the local server is up)
code=$(curl -s -o /dev/null -m 3 -w '%{http_code}' http://127.0.0.1:8080/health)
case "$code" in 200|401) ok "gateway local server reachable (HTTP $code)";;
  500) ok "gateway reachable, health has warnings (e.g. recent failed sends; see curl 127.0.0.1:8080/health)";;
  *) bad "gateway not reachable (HTTP $code) - open the app, enable Local server, tap Start";; esac

# Auth check, reading creds from .env without printing them
if [ -z "${GATEWAY_USER:-}" ] && [ -f .env ]; then
  GATEWAY_USER=$(grep -E '^GATEWAY_USER=' .env | cut -d= -f2-)
  GATEWAY_PASS=$(grep -E '^GATEWAY_PASS=' .env | cut -d= -f2-)
fi
if [ -n "${GATEWAY_USER:-}" ]; then
  code=$(curl -s -o /dev/null -m 3 -w '%{http_code}' -u "$GATEWAY_USER:$GATEWAY_PASS" http://127.0.0.1:8080/webhooks)
  [ "$code" = 200 ] && ok "gateway credentials accepted" || bad "gateway credentials rejected (HTTP $code)"
fi

# Backend reachable from the phone side?
code=$(adb shell "curl -s -o /dev/null -m 3 -w '%{http_code}' http://127.0.0.1:3000/ 2>/dev/null || echo none" | tr -d '\r')
case "$code" in none|"") code=$(curl -s -o /dev/null -m 3 -w '%{http_code}' http://127.0.0.1:3000/)
  [ "$code" != 000 ] && ok "backend up on laptop:3000 (HTTP $code)" || bad "backend not running on laptop:3000";;
  000) bad "phone cannot reach laptop:3000 (is the backend running?)";;
  *) ok "phone reaches backend via reverse (HTTP $code)";; esac

[ $fail = 0 ] && echo "ALL OK" || { echo "SOME CHECKS FAILED"; exit 1; }
