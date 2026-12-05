// Khoon's brain: donor registration, blood requests, donor matching, replies (SMS / WhatsApp / web).
import { stmt, now, DAY } from './db.js';
import crypto from 'node:crypto';
import { hashPhone, encrypt, decrypt, normalizePhone } from './secure.js';
import { sendSms, logIncoming } from './sms.js';
import { CITIES, distanceKm } from './places.js';
import { matchCity, matchArea, matchHospital, parseBloodGroup } from './match.js';

// Prototype rest intervals (NOT clinically approved): 90 days male/other/unknown, 120 days female.
// Real rules must be confirmed with the partner blood bank (see README).
export const restDays = (gender) => (gender === 'female' ? 120 : 90);
const ASK_COUNT = 5;            // donors asked per request at first
const RADII_KM = [15, 30];      // search radius, widened if nobody found
const MAX_REQUESTS_PER_DAY = 2; // anti-spam per phone
const STAFF = new Set(
  (process.env.STAFF_PHONES || '03991110099').split(',').map((p) => normalizePhone(p.trim()))
);

const HELP =
  'Khoon help:\n' +
  'Donor: REG B+ Islamabad, G-9\n' +
  'Need blood: NEED B+ Islamabad, G-8, PIMS URGENT\n' +
  'Reply: YES 1234 / NO 1234\n' +
  'Leave: STOP';

const q = {
  donorByHash: stmt('SELECT * FROM donors WHERE phone_hash = ?'),
  donorById: stmt('SELECT * FROM donors WHERE id = ?'),
  insertDonor: stmt(
    `INSERT INTO donors (phone_hash, phone_enc, name, blood, city, area, lat, lng, gender, last_donated, consent_at, channel, synthetic, created)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
     ON CONFLICT(phone_hash) DO UPDATE SET blood=excluded.blood, city=excluded.city, area=excluded.area,
       lat=excluded.lat, lng=excluded.lng, name=COALESCE(excluded.name, donors.name),
       gender=COALESCE(excluded.gender, donors.gender), last_donated=COALESCE(excluded.last_donated, donors.last_donated),
       consent_at=excluded.consent_at, channel=excluded.channel`
  ),
  deleteDonor: stmt('DELETE FROM donors WHERE phone_hash = ?'),
  request: stmt('SELECT * FROM requests WHERE code = ?'),
  insertRequest: stmt(
    `INSERT INTO requests (code, requester_hash, requester_enc, blood, city, area, hospital, lat, lng, urgency, status, patient_id, token, created, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`
  ),
  setRequest: stmt('UPDATE requests SET status = ?, donor_id = COALESCE(?, donor_id), updated = ? WHERE code = ?'),
  requestsToday: stmt('SELECT COUNT(*)::int AS n FROM requests WHERE requester_hash = ? AND created > ? AND patient_id IS NULL'),
  candidates: stmt(
    `SELECT * FROM donors WHERE blood = ? AND city = ?
       AND (last_donated IS NULL OR last_donated < CASE WHEN gender = 'female' THEN ?::bigint ELSE ?::bigint END)
       AND phone_hash != ?
       AND id NOT IN (SELECT a.donor_id FROM asks a JOIN requests r ON r.code = a.code
                      WHERE r.status = 'open' AND a.status = 'asked')
       AND id NOT IN (SELECT donor_id FROM asks WHERE code = ?)`
  ),
  insertAsk: stmt('INSERT INTO asks (code, donor_id, status, distance_km, asked_at) VALUES (?, ?, ?, ?, ?)'),
  ask: stmt('SELECT * FROM asks WHERE code = ? AND donor_id = ?'),
  setAsk: stmt('UPDATE asks SET status = ? WHERE code = ? AND donor_id = ?'),
  openAsks: stmt(
    `SELECT a.* FROM asks a JOIN requests r ON r.code = a.code WHERE a.donor_id = ? AND a.status = 'asked' AND r.status = 'open'`
  ),
  asksForCode: stmt("SELECT * FROM asks WHERE code = ? AND status = 'asked'"),
  touchAsked: stmt('UPDATE donors SET last_asked = ? WHERE id = ?'),
  setDonated: stmt('UPDATE donors SET last_donated = ? WHERE id = ?'),
  getPending: stmt('SELECT * FROM pending WHERE phone_hash = ?'),
  setPending: stmt('INSERT INTO pending (phone_hash, kind, data, created) VALUES (?, ?, ?, ?) ON CONFLICT (phone_hash) DO UPDATE SET kind = EXCLUDED.kind, data = EXCLUDED.data, created = EXCLUDED.created'),
  clearPending: stmt('DELETE FROM pending WHERE phone_hash = ?'),
  openByRequester: stmt("SELECT * FROM requests WHERE requester_hash = ? AND status IN ('open','matched') ORDER BY created DESC"),
  allAsks: stmt('SELECT * FROM asks WHERE code = ?'),
  patient: stmt('SELECT * FROM patients WHERE id = ?'),
  bumpPatient: stmt('UPDATE patients SET next_due = ? WHERE id = ?'),
};

const fmtDate = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

async function newCode() {
  for (;;) {
    const c = String(1000 + Math.floor(Math.random() * 9000));
    if (!await q.request.get(c)) return c;
  }
}

// ---------- parsing location parts ----------

// "Islamabad, G-8, PIMS" or "Islamabad G-8 PIMS". Returns { city, area?, hospital?, options?, error? }
function parsePlace(text, { wantHospital }) {
  const parts = text.split(',').map((s) => s.trim()).filter(Boolean);
  let cityKey = null, rest = [];
  if (parts.length > 1) {
    cityKey = matchCity(parts[0]);
    rest = parts.slice(1);
  } else {
    // No commas: try first one or two words as the city.
    const words = text.split(/\s+/).filter(Boolean);
    for (const n of [1, 2]) {
      const c = matchCity(words.slice(0, n).join(' '));
      if (c) { cityKey = c; rest = [words.slice(n).join(' ')].filter(Boolean); break; }
    }
  }
  if (!cityKey) return { error: 'city' };

  let area = null, hospital = null, options = null;
  // No commas, e.g. "g8 pims hospital": try the last 1-3 words as the hospital, the rest as the area.
  if (wantHospital && rest.length === 1 && rest[0].includes(' ')) {
    const words = rest[0].split(/\s+/);
    for (let k = Math.min(3, words.length - 1); k >= 1; k--) {
      const h = matchHospital(cityKey, words.slice(-k).join(' '));
      if (h.hospital || h.options) { rest = [words.slice(0, -k).join(' '), words.slice(-k).join(' ')]; break; }
    }
  }
  if (wantHospital) {
    // Last part is the hospital; if only one part left, try it as hospital, then as area.
    const hospText = rest.length > 1 ? rest[rest.length - 1] : rest[0];
    const areaText = rest.length > 1 ? rest.slice(0, -1).join(' ') : null;
    if (hospText) {
      const h = matchHospital(cityKey, hospText);
      if (h.hospital) hospital = h.hospital;
      else if (h.options) options = h.options;
      else if (!areaText) area = matchArea(cityKey, hospText);
    }
    if (areaText) area = matchArea(cityKey, areaText);
    if (!hospital && !options && !area) return { city: cityKey, error: 'hospital' };
  } else {
    area = rest[0] ? matchArea(cityKey, rest[0]) : null;
    if (!area) return { city: cityKey, error: 'area' };
  }
  return { city: cityKey, area, hospital, options };
}

// ---------- commands ----------

async function cmdReg(phone, body) {
  const g = body.match(/\b(female|aurat|f|male|mard|m)\b/i);
  const gender = g ? (/^(female|aurat|f)$/i.test(g[1]) ? 'female' : 'male') : null;
  if (g) body = body.replace(g[0], ' ');
  const bg = parseBloodGroup(body);
  if (!bg) return reply(phone, 'Blood group samajh nahi aya. Example: REG B+ Islamabad, G-9');
  const p = parsePlace(bg.rest, { wantHospital: false });
  if (p.error === 'city') return reply(phone, `Shehar ka naam likhein. Example: REG ${bg.group} Islamabad, G-9`);
  if (p.error === 'area') return reply(phone, `${CITIES[p.city].name} mein area likhein. Example: REG ${bg.group} ${CITIES[p.city].name}, G-9`);
  await q.insertDonor.run(hashPhone(phone), encrypt(normalizePhone(phone)), null, bg.group, p.city, p.area.name, p.area.lat, p.area.lng,
    gender, null, now(), 'message', now());
  return reply(phone,
    `Shukriya! Aap ${bg.group} donor registered hain, ${p.area.name}, ${CITIES[p.city].name}. ` +
    'Zaroorat par hum SMS karein ge. Chhorna ho to STOP bhejein.');
}

async function cmdStop(phone) {
  const d = await q.donorByHash.get(hashPhone(phone));
  if (!d) return reply(phone, 'Aap registered donor nahi hain. ' + HELP);
  await q.deleteDonor.run(hashPhone(phone));
  return reply(phone, 'Aap ka data delete kar diya gaya hai. Shukriya!');
}

async function cmdNeed(phone, body) {
  const ph = hashPhone(phone);
  if ((await q.requestsToday.get(ph, now() - DAY)).n >= MAX_REQUESTS_PER_DAY)
    return reply(phone, 'Aaj ki request limit poori ho gayi. Emergency mein hospital blood bank se rabta karein.');
  const bg = parseBloodGroup(body);
  if (!bg) return reply(phone, 'Blood group likhein. Example: NEED B+ Islamabad, G-8, PIMS URGENT');
  let rest = bg.rest;
  const urgent = /\b(URGENT|EMERGENCY|FORAN|JALDI)\b/i.test(rest);
  rest = rest.replace(/\b(URGENT|EMERGENCY|FORAN|JALDI|NORMAL)\b/gi, '').trim();
  const p = parsePlace(rest, { wantHospital: true });
  if (p.error === 'city') return reply(phone, `Shehar likhein. Example: NEED ${bg.group} Islamabad, G-8, PIMS`);
  if (p.error === 'hospital')
    return reply(phone, `Hospital ka naam samajh nahi aya. Example: NEED ${bg.group} ${CITIES[p.city].name}, G-8, PIMS`);

  const base = { blood: bg.group, city: p.city, area: p.area?.name || null, urgency: urgent ? 'URGENT' : 'NORMAL' };
  if (p.options) {
    await q.setPending.run(ph, 'pick_hospital', JSON.stringify({ ...base, options: p.options }), now());
    return reply(phone, 'Kaunsa hospital? ' + p.options.map((o, i) => `${i + 1} ${o.name}`).join(', ') + '. Sirf number bhejein.');
  }
  const loc = p.hospital || p.area;
  return createRequest({ phone, ...base, hospital: p.hospital?.name || null, lat: loc.lat, lng: loc.lng });
}

async function pickHospital(phone, pending, text) {
  const data = JSON.parse(pending.data);
  const i = parseInt(text, 10) - 1;
  const h = data.options[i];
  if (!h) return reply(phone, `1 se ${data.options.length} tak number bhejein.`);
  await q.clearPending.run(hashPhone(phone));
  return createRequest({ phone, blood: data.blood, city: data.city, area: data.area, urgency: data.urgency, hospital: h.name, lat: h.lat, lng: h.lng });
}

export async function createRequest({ phone, blood, city, area, hospital, lat, lng, urgency, patientId = null }) {
  const code = await newCode();
  const token = crypto.randomBytes(12).toString('base64url');
  await q.insertRequest.run(code, hashPhone(phone), encrypt(normalizePhone(phone)), blood, city, area, hospital, lat, lng, urgency, patientId, token, now(), now());
  await notifyNewRequest(code, phone);
  return { code, token };
}

async function notifyNewRequest(code, phone) {
  const { blood, city, area, hospital } = await q.request.get(code);
  const where = hospital || `${area}, ${CITIES[city].name}`;
  const asked = await askMoreDonors(code, ASK_COUNT);
  if (asked === 0) {
    await q.setRequest.run('nodonor', null, now(), code);
    return reply(phone,
      `Request ${code}: abhi ${CITIES[city].name} mein ${blood} donor available nahi. ` +
      'Foran hospital blood bank ya 1122 se rabta karein.');
  }
  return reply(phone,
    `Request ${code} mil gayi: ${blood} at ${where}. ${asked} donors ko message kar diya. ` +
    `Jaise hi koi YES kahe ga hum aap ko bataein ge. Cancel: CANCEL ${code}`);
}

// Ask up to n new eligible donors, nearest first, least-recently-asked first.
async function askMoreDonors(code, n) {
  const r = await q.request.get(code);
  const all = (await q.candidates.all(r.blood, r.city, now() - restDays('female') * DAY, now() - restDays('male') * DAY, r.requester_hash, code))
    .map((d) => ({ d, km: distanceKm(r.lat, r.lng, d.lat, d.lng) }));
  let pool = [];
  for (const radius of RADII_KM) {
    pool = all.filter((x) => x.km <= radius);
    if (pool.length) break;
  }
  // Rotation: within a 5 km band, prefer donors asked least recently (never asked = first).
  pool.sort((a, b) => Math.floor(a.km / 5) - Math.floor(b.km / 5) || (a.d.last_asked || 0) - (b.d.last_asked || 0) || a.km - b.km);
  const chosen = pool.slice(0, n);
  const where = r.hospital || `${r.area}, ${CITIES[r.city].name}`;
  for (const { d, km } of chosen) {
    await q.insertAsk.run(code, d.id, 'asked', km, now());
    await q.touchAsked.run(now(), d.id);
    await sendSms(decrypt(d.phone_enc),
      `${r.urgency === 'URGENT' ? 'URGENT: ' : ''}${r.blood} blood chahiye at ${where} (${km.toFixed(1)} km). ` +
      `Kya aap de sakte hain? Reply YES ${code} ya NO ${code}. Hospital eligibility check kare ga.`,
      { synthetic: !!d.synthetic });
  }
  return chosen.length;
}

// YES / NO. Code is optional when the donor has exactly one open ask.
async function cmdAnswer(phone, yes, codeArg) {
  const d = await q.donorByHash.get(hashPhone(phone));
  if (!d) return reply(phone, 'Aap registered donor nahi hain. ' + HELP);
  let code = codeArg;
  if (!code) {
    const open = await q.openAsks.all(d.id);
    if (open.length === 1) code = open[0].code;
    else if (open.length > 1) return reply(phone, `Code ke sath bhejein: ${yes ? 'YES' : 'NO'} ${open.map((a) => a.code).join(' / ')}`);
    else return reply(phone, 'Aap ke liye koi open request nahi hai. Shukriya!');
  }
  const r = await q.request.get(code);
  const ask = r && await q.ask.get(code, d.id);
  if (!r || !ask) return reply(phone, `Request ${code} aap ke liye nahi mili.`);
  if (r.status !== 'open') {
    await q.setAsk.run('closed', code, d.id);
    return reply(phone, `Shukriya! Request ${code} ke liye donor mil chuka hai.`);
  }
  if (!yes) {
    await q.setAsk.run('no', code, d.id);
    await reply(phone, 'Koi baat nahi, shukriya!');
    const more = await askMoreDonors(code, 1);
    if (more === 0 && (await q.asksForCode.all(code)).length === 0) {
      await q.setRequest.run('nodonor', null, now(), code);
      await sendSms(decrypt(r.requester_enc), `Request ${code}: abhi koi donor nahi mila. Hospital blood bank ya 1122 se rabta karein.`);
    }
    return;
  }
  // First YES wins.
  await q.setAsk.run('yes', code, d.id);
  await q.setRequest.run('matched', d.id, now(), code);
  const requesterPhone = decrypt(r.requester_enc);
  const donorPhone = decrypt(d.phone_enc);
  const where = r.hospital || `${r.area}, ${CITIES[r.city].name}`;
  await reply(phone, `JazakAllah! Request ${code}: ${where} jayein. Mareez ke ghar wale: ${requesterPhone}. Hospital eligibility check kare ga.`);
  await sendSms(requesterPhone, `Donor mil gaya! Request ${code}: ${d.blood} donor ${d.name ? d.name + ', ' : ''}${donorPhone} aa raha hai ${where}.`);
  for (const other of await q.asksForCode.all(code)) {
    await q.setAsk.run('closed', code, other.donor_id);
    const od = await q.donorById.get(other.donor_id);
    if (od) await sendSms(decrypt(od.phone_enc), `Request ${code} ke liye donor mil gaya. Shukriya!`, { synthetic: !!od.synthetic });
  }
}

async function cmdDonated(phone, code) {
  if (!STAFF.has(normalizePhone(phone))) return reply(phone, 'DONATED sirf hospital staff bhej sakta hai.');
  return markDonated(code, phone);
}

// Used by SMS (staff) and by the dashboard.
export async function markDonated(code, staffPhone = null) {
  const r = await q.request.get(code);
  if (!r || r.status !== 'matched') {
    if (staffPhone) await reply(staffPhone, `Request ${code} matched nahi hai.`);
    return false;
  }
  await q.setRequest.run('done', null, now(), code);
  await q.setDonated.run(now(), r.donor_id);
  const d = await q.donorById.get(r.donor_id);
  if (d) await sendSms(decrypt(d.phone_enc), `Shukriya! Aap ne zindagi bachai. Agli dafa ${fmtDate(now() + restDays(d.gender) * DAY)} ke baad.`, { synthetic: !!d.synthetic });
  if (r.patient_id) {
    const p = await q.patient.get(r.patient_id);
    if (p) await q.bumpPatient.run(now() + p.interval_days * DAY, p.id);
  }
  if (staffPhone) await reply(staffPhone, `Request ${code} closed. Donor ka rest period shuru.`);
  return true;
}

async function cmdCancel(phone, codeArg) {
  const mine = await q.openByRequester.all(hashPhone(phone));
  const r = codeArg ? mine.find((x) => x.code === codeArg) : mine[0];
  if (!r) return reply(phone, 'Aap ki koi open request nahi hai.');
  await q.setRequest.run('cancelled', null, now(), r.code);
  for (const a of await q.asksForCode.all(r.code)) {
    await q.setAsk.run('closed', r.code, a.donor_id);
    const d = await q.donorById.get(a.donor_id);
    if (d) await sendSms(decrypt(d.phone_enc), `Request ${r.code} cancel ho gayi. Shukriya!`, { synthetic: !!d.synthetic });
  }
  return reply(phone, `Request ${r.code} cancel kar di gayi.`);
}

const reply = (phone, text) => sendSms(phone, text);

// ---------- entry point ----------

export async function handleIncoming(phone, rawText) {
  const text = String(rawText || '').trim();
  await logIncoming(phone, text);
  const [first = '', second = ''] = text.split(/\s+/);
  const cmd = first.toUpperCase();
  const body = text.slice(first.length).trim();
  const codeArg = /^\d{4}$/.test(second) ? second : null;

  // Waiting for a numbered menu answer?
  const pending = await q.getPending.get(hashPhone(phone));
  if (pending && /^\d$/.test(text)) return pickHospital(phone, pending, text);
  if (pending && !/^\d$/.test(text)) await q.clearPending.run(hashPhone(phone));

  switch (cmd) {
    case 'REG': case 'REGISTER': return cmdReg(phone, body);
    case 'NEED': case 'BLOOD': return cmdNeed(phone, body);
    case 'YES': case 'HAAN': case 'HAN': return cmdAnswer(phone, true, codeArg);
    case 'NO': case 'NAHI': case 'NAHIN': return cmdAnswer(phone, false, codeArg);
    case 'DONATED': return codeArg ? cmdDonated(phone, codeArg) : reply(phone, 'Example: DONATED 1234');
    case 'CANCEL': return cmdCancel(phone, codeArg);
    case 'STOP': return cmdStop(phone);
    default: return reply(phone, HELP);
  }
}

// ---------- thalassemia schedule ----------

const dueSoon = stmt(
  `SELECT * FROM patients p WHERE p.next_due <= ?
     AND NOT EXISTS (SELECT 1 FROM requests r WHERE r.patient_id = p.id AND r.status IN ('open','matched'))`
);

export async function runSchedule() {
  const lead = 3 * DAY;
  let created = 0;
  for (const p of await dueSoon.all(now() + lead)) {
    const phone = decrypt(p.guardian_enc);
    await sendSms(phone, `${p.name || 'Mareez'} ki agli transfusion ${fmtDate(p.next_due)} ko hai. Hum ${p.blood} donor dhoond rahe hain.`, { synthetic: !!p.synthetic });
    await createRequest({ phone, blood: p.blood, city: p.city, area: null, hospital: p.hospital, lat: p.lat, lng: p.lng, urgency: 'SCHEDULED', patientId: p.id });
    created++;
  }
  return created;
}

// ---------- web API helpers ----------

const BLOODS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

export async function registerDonorWeb({ name, phone, blood, gender, city, area, lastDonated, consent }) {
  const ph = normalizePhone(phone);
  if (!/^03\d{9}$/.test(ph)) return { error: 'phone' };
  if (!BLOODS.includes(blood)) return { error: 'blood' };
  if (!['male', 'female', 'other'].includes(gender)) return { error: 'gender' };
  if (!consent) return { error: 'consent' };
  const a = matchArea(city, area);
  if (!CITIES[city] || !a) return { error: 'area' };
  let last = null;
  if (lastDonated) {
    last = Date.parse(lastDonated);
    if (Number.isNaN(last) || last > now()) return { error: 'date' };
  }
  await q.insertDonor.run(hashPhone(ph), encrypt(ph), String(name || '').slice(0, 40) || null, blood, city, a.name, a.lat, a.lng,
    gender, last, now(), 'web', now());
  const eligibleFrom = last ? last + restDays(gender) * DAY : now();
  await sendSms(ph, `Khoon: Shukriya ${name || ''}! Aap ${blood} donor hain (${a.name}, ${CITIES[city].name}). ` +
    'Zaroorat par message aaye ga: YES ya NO se jawab dein. Chhorna ho to STOP bhejein.');
  return { ok: true, eligibleFrom };
}

export async function requestStatus(code, token) {
  const r = await q.request.get(code);
  if (!r || !token || r.token !== token) return null;
  const rows = await q.allAsks.all(code);
  const counts = { asked: 0, yes: 0, no: 0, closed: 0 };
  for (const a of rows) counts[a.status] = (counts[a.status] || 0) + 1;
  const out = {
    code, status: r.status, blood: r.blood, city: CITIES[r.city].name, area: r.area, hospital: r.hospital,
    urgency: r.urgency, created: r.created,
    asked: (rows).length, waiting: counts.asked, declined: counts.no,
  };
  if (r.donor_id && ['matched', 'done'].includes(r.status)) {
    const d = await q.donorById.get(r.donor_id);
    if (d) out.donor = { name: d.name, phone: decrypt(d.phone_enc), distanceKm: (rows).find((a) => a.donor_id === d.id)?.distance_km };
  }
  return out;
}

export async function closeRequestWeb(code, token, received) {
  const r = await q.request.get(code);
  if (!r || r.token !== token) return false;
  if (received && r.status === 'matched') return markDonated(code);
  if (['open', 'matched'].includes(r.status)) {
    await q.setRequest.run('cancelled', null, now(), code);
    for (const a of await q.asksForCode.all(code)) {
      await q.setAsk.run('closed', code, a.donor_id);
      const d = await q.donorById.get(a.donor_id);
      if (d) await sendSms(decrypt(d.phone_enc), `Request ${code} band ho gayi. Shukriya!`, { synthetic: !!d.synthetic });
    }
    if (r.donor_id) {
      const d = await q.donorById.get(r.donor_id);
      if (d) await sendSms(decrypt(d.phone_enc), `Request ${code} band ho gayi, ab zaroorat nahi. Shukriya!`, { synthetic: !!d.synthetic });
    }
  }
  return true;
}

// Ask more donors from the web page (e.g. after declines).
export async function askMoreWeb(code, token) {
  const r = await q.request.get(code);
  if (!r || r.token !== token) return null;
  if (!['open', 'nodonor'].includes(r.status)) return 0;
  if (r.status === 'nodonor') await q.setRequest.run('open', null, now(), code);
  const n = await askMoreDonors(code, ASK_COUNT);
  if (n === 0 && (await q.asksForCode.all(code)).length === 0) await q.setRequest.run('nodonor', null, now(), code);
  return n;
}
