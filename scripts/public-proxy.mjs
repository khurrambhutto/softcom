// Public front door for the deployed site. The Cloudflare tunnel points here (port 3001),
// and only the routes the public web app needs are passed on to the backend (port 3000).
// Blocked for the public: the SMS simulator and its APIs, the message feed (contains SMS text),
// the reset/schedule admin routes and the gateway webhooks (those arrive over USB, not the internet).
// Run: node scripts/public-proxy.mjs
import http from 'node:http';

const TARGET = { host: '127.0.0.1', port: Number(process.env.BACKEND_PORT || 3000) };
const PORT = Number(process.env.PROXY_PORT || 3001);
const HOST = process.env.PROXY_HOST || '127.0.0.1';

const ALLOW = [
  ['GET', /^\/$/],
  ['GET', /^\/health$/],
  ['GET', /^\/api\/(places|banks|stats)$/],
  ['POST', /^\/api\/(donors|requests)$/],
  ['GET', /^\/api\/requests\/[A-Z0-9]+$/],
  ['POST', /^\/api\/requests\/[A-Z0-9]+\/(close|more)$/],
];
// On a cloud host the phone reaches the backend over the internet (gateway cloud mode), so the
// webhook must pass too. It is still checked against WEBHOOK_KEY by the backend.
if (process.env.ALLOW_WEBHOOK === '1') ALLOW.push(['POST', /^\/webhook\/sms$/]);

http.createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (!ALLOW.some(([m, re]) => m === req.method && re.test(path))) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end('{"error":"not found"}');
  }
  const headers = { ...req.headers, host: `${TARGET.host}:${TARGET.port}` };
  const up = http.request({ ...TARGET, method: req.method, path: req.url, headers }, (r) => {
    res.writeHead(r.statusCode || 502, r.headers);
    r.pipe(res);
  });
  up.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end('{"error":"backend offline"}');
  });
  req.pipe(up);
}).listen(PORT, HOST, () => console.log(`public proxy on http://127.0.0.1:${PORT} -> backend :${TARGET.port}`));
