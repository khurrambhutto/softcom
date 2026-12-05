#!/usr/bin/env bash
# Points the Cloudflare Pages site (vena) at the current tunnel URL and deploys it.
# Usage: ./scripts/deploy-pages.sh https://xxxx.trycloudflare.com   (default: last URL from go-live.sh)
set -eu
cd "$(dirname "$0")/.."
url="${1:-$(cat /tmp/vena-live/tunnel-url 2>/dev/null || true)}"
[[ "$url" =~ ^https://[a-z0-9-]+\.trycloudflare\.com$ ]] || { echo "Give the tunnel URL, e.g. https://abc-def.trycloudflare.com"; exit 1; }
f='deploy/pages/functions/[[path]].js'
sed -i "s#^const TUNNEL = '.*';#const TUNNEL = '$url';#" "$f"
cd deploy/pages
npx --yes wrangler@4 pages project list 2>/dev/null | grep -qw vena || npx --yes wrangler@4 pages project create vena --production-branch main
npx --yes wrangler@4 pages deploy static --project-name vena --branch main --commit-dirty=true
