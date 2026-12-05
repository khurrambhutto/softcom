// Tiny HTTP server, no framework.
//   POST /webhook/sms      incoming SMS from the Android SMS Gateway app
//   GET  /                 Khoon web app (find blood / donate)
//   GET  /sim              SMS simulator (test without real SMS; demo backup)
//   GET|POST /webhook/whatsapp  WhatsApp Cloud API webhook
//   /api/*                 simulator + dashboard JSON
import http from 'node:http';
import fs from 'node:fs';
import { migrate, pool, resetAll } from './src/db.js';
import { seed } from './src/seed.js';
import { handleIncoming, runSchedule, createRequest, registerDonorWeb, requestStatus, closeRequestWeb, askMoreWeb } from './src/core.js';
import { CITIES, AREAS, HOSPITALS, distanceKm } from './src/places.js';
import { matchArea, matchHospital, BLOOD_GROUPS } from './src/match.js';
import { hashPhone, normalizePhone } from './src/secure.js';

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || '';      // protects reset in production
const WEBHOOK_KEY = process.env.WEBHOOK_KEY || '';  // shared secret in the gateway webhook URL

// Handle one message at a time so two "YES" replies can't both win.
let chain = Promise.resolve();
const handle = (phone, text) => (chain = chain.then(() => handleIncoming(phone, text)).catch((e) => console.error('[handle]', e)));

const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};

async function readJson(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 1e5) throw new Error('too large');
  }
  return data ? JSON.parse(data) : {};
}

const page = (file) => fs.readFileSync(new URL(`./public/${file}`, import.meta.url));

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && url.pathname === '/') return send(res, 200, page('index.html'), 'text/html; charset=utf-8');
    if (req.method === 'GET' && url.pathname === '/sim') return send(res, 200, page('sim.html'), 'text/html; charset=utf-8');
    if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true });

    // Incoming SMS from SMS Gateway for Android (event "sms:received").
    if (req.method === 'POST' && url.pathname === '/webhook/sms') {
      if (WEBHOOK_KEY && url.searchParams.get('key') !== WEBHOOK_KEY) return send(res, 401, { error: 'bad key' });
      const body = await readJson(req);
      const p = body.payload || body;
      const phone = p.phoneNumber || p.sender || p.from;
      const text = p.message || p.text;
      if (body.event && body.event !== 'sms:received') return send(res, 200, { ok: true });
      if (phone && text) handle(phone, String(text).slice(0, 320));
      return send(res, 200, { ok: true });
    }

    // WhatsApp Cloud API webhook: GET = verification, POST = incoming messages.
    if (url.pathname === '/webhook/whatsapp') {
      if (req.method === 'GET') {
        const ok = url.searchParams.get('hub.mode') === 'subscribe' && process.env.WA_VERIFY_TOKEN &&
          url.searchParams.get('hub.verify_token') === process.env.WA_VERIFY_TOKEN;
        return ok ? send(res, 200, url.searchParams.get('hub.challenge'), 'text/plain') : send(res, 403, { error: 'forbidden' });
      }
      if (req.method === 'POST') {
        const body = await readJson(req);
        for (const e of body.entry || []) for (const c of e.changes || []) for (const m of c.value?.messages || []) {
          if (m.type === 'text' && m.from) handle('+' + m.from, String(m.text.body).slice(0, 320));
        }
        return send(res, 200, { ok: true });
      }
    }

    // ----- web app API -----
    if (req.method === 'GET' && url.pathname === '/api/places') {
      const out = Object.entries(CITIES).map(([key, c]) => ({
        key, name: c.name, areas: AREAS[key].map((a) => a[0]), hospitals: HOSPITALS[key].map((h) => h[0]) }));
      return send(res, 200, { cities: out, blood: BLOOD_GROUPS });
    }
    if (req.method === 'GET' && url.pathname === '/api/banks') {
      const city = url.searchParams.get('city');
      if (!CITIES[city]) return send(res, 400, { error: 'city' });
      const a = matchArea(city, url.searchParams.get('area') || '');
      const banks = HOSPITALS[city].map(([name, , lat, lng]) => ({
        name, km: a ? Math.round(distanceKm(a.lat, a.lng, lat, lng) * 10) / 10 : null,
        maps: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`, stock: null,
      })).sort((x, y) => (x.km ?? 0) - (y.km ?? 0));
      return send(res, 200, { banks });
    }
    if (req.method === 'POST' && url.pathname === '/api/donors') {
      const b = await readJson(req);
      const r = await (chain = chain.then(() => registerDonorWeb(b)));
      return send(res, r.error ? 400 : 200, r);
    }
    if (req.method === 'POST' && url.pathname === '/api/requests') {
      const b = await readJson(req);
      const phone = normalizePhone(b.phone);
      if (!/^03\d{9}$/.test(phone)) return send(res, 400, { error: 'phone' });
      if (!BLOOD_GROUPS.includes(b.blood)) return send(res, 400, { error: 'blood' });
      if (!CITIES[b.city]) return send(res, 400, { error: 'city' });
      const a = matchArea(b.city, b.area || '');
      if (!a) return send(res, 400, { error: 'area' });
      const h = b.hospital ? matchHospital(b.city, b.hospital).hospital : null;
      const { rows: [{ n }] } = await pool.query(
        "SELECT COUNT(*)::int AS n FROM requests WHERE requester_hash = $1 AND created > $2", [hashPhone(phone), Date.now() - 864e5]);
      if (n >= 2) return send(res, 429, { error: 'limit' });
      const r = await (chain = chain.then(() => createRequest({
        phone, blood: b.blood, city: b.city, area: a.name, hospital: h ? h.name : null,
        lat: h ? h.lat : a.lat, lng: h ? h.lng : a.lng, urgency: b.urgent ? 'URGENT' : 'NORMAL' })));
      return send(res, 200, r);
    }
    let m = url.pathname.match(/^\/api\/requests\/([A-Z0-9]+)(\/close|\/more)?$/);
    if (m) {
      const [, code, action] = m;
      if (req.method === 'GET' && !action) {
        const r = await requestStatus(code, url.searchParams.get('token'));
        return r ? send(res, 200, r) : send(res, 404, { error: 'not found' });
      }
      if (req.method === 'POST' && action) {
        const b = await readJson(req);
        const r = await (chain = chain.then(() => action === '/close'
          ? closeRequestWeb(code, b.token, !!b.received) : askMoreWeb(code, b.token)));
        if (r === null || r === false) return send(res, 404, { error: 'not found' });
        return send(res, 200, { ok: true, asked: typeof r === 'number' ? r : undefined });
      }
    }

    // ----- simulator -----
    if (req.method === 'POST' && url.pathname === '/api/sim/send') {
      const { phone, text } = await readJson(req);
      if (!normalizePhone(phone) || !text) return send(res, 400, { error: 'phone and text required' });
      await handle(phone, String(text).slice(0, 320));
      return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/sim/messages') {
      const { rows } = await pool.query(
        'SELECT id, direction, text, ts FROM messages WHERE phone_hash = $1 ORDER BY id DESC LIMIT 50',
        [hashPhone(url.searchParams.get('phone'))]);
      return send(res, 200, rows.reverse());
    }
    if (req.method === 'GET' && url.pathname === '/api/feed') {
      const { rows } = await pool.query('SELECT id, phone_masked, direction, text, ts FROM messages ORDER BY id DESC LIMIT 40');
      return send(res, 200, rows);
    }
    if (req.method === 'GET' && url.pathname === '/api/stats') {
      const { rows: [s] } = await pool.query(`SELECT
        (SELECT COUNT(*)::int FROM donors) donors,
        (SELECT COUNT(*)::int FROM requests WHERE status = 'open') open,
        (SELECT COUNT(*)::int FROM requests WHERE status = 'matched') matched,
        (SELECT COUNT(*)::int FROM requests WHERE status = 'done') done,
        (SELECT COUNT(*)::int FROM messages) sms`);
      return send(res, 200, s);
    }
    if (req.method === 'POST' && url.pathname === '/api/sim/reset') {
      if (ADMIN_KEY && req.headers['x-admin-key'] !== ADMIN_KEY) return send(res, 401, { error: 'admin key required' });
      await resetAll();
      await seed();
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/schedule/run') {
      const created = await (chain = chain.then(runSchedule));
      return send(res, 200, { created });
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    console.error(e);
    send(res, 500, { error: 'server error' });
  }
});

await migrate();
await seed();
setInterval(() => { chain = chain.then(runSchedule).catch((e) => console.error('[schedule]', e)); }, 60_000);
server.listen(PORT, () => console.log(`Blood SMS running on http://localhost:${PORT}`));
