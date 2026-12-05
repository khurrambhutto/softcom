// Cloudflare Pages Function: forwards every request to the laptop backend through the tunnel.
// TUNNEL is rewritten by scripts/deploy-pages.sh.
const TUNNEL = 'https://estimate-admission-since-stockholm.trycloudflare.com';

const OFFLINE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Vena</title><body style="font-family:system-ui;background:#EEF7F3;color:#26324B;display:grid;place-items:center;min-height:90vh;margin:0;padding:16px;text-align:center">
<div><h1 style="color:#C4304A">Vena</h1><p>The Vena server is restarting. Please try again in a minute.</p>
<p>In an emergency, call Rescue 1122.</p></div>`;

export async function onRequest({ request }) {
  const url = new URL(request.url);
  const target = TUNNEL + url.pathname + url.search;
  try {
    const res = await fetch(new Request(target, request), { redirect: 'manual' });
    if (res.status === 530 || res.status === 502) throw new Error('tunnel down');
    return res;
  } catch {
    return new Response(OFFLINE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
}
