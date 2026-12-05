// Start command for a cloud host (e.g. Render free tier): `node scripts/cloud-start.mjs`.
// Runs the backend on an internal port and puts the public filter (public-proxy.mjs) on the host's $PORT,
// so the SMS simulator, message feed and admin routes are never reachable from the internet.
import { spawn } from 'node:child_process';

const PUBLIC_PORT = process.env.PORT || '10000';
const INTERNAL = process.env.BACKEND_PORT || '3100';
const run = (file, env) => {
  const p = spawn(process.execPath, [file], { stdio: 'inherit', env: { ...process.env, ...env } });
  p.on('exit', (code) => { console.error(`${file} exited (${code}); stopping`); process.exit(code || 1); });
  return p;
};
run('server.js', { PORT: INTERNAL });
run('scripts/public-proxy.mjs', { PROXY_PORT: PUBLIC_PORT, PROXY_HOST: '0.0.0.0', BACKEND_PORT: INTERNAL, ALLOW_WEBHOOK: '1' });
