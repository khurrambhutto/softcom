// Fills the database with SYNTHETIC donors. No real people's data.
// All demo numbers use the unallocated 0399 prefix, so a real SMS is never sent to them.
// Blood group weights come from Karachi/Lahore studies: O+ 31, B+ 30, A+ 22, AB+ 7.5, negatives ~9.5.
import { pool, now, DAY } from './db.js';
import { hashPhone, encrypt } from './secure.js';
import { AREAS, HOSPITALS } from './places.js';

const WEIGHTS = [['O+', 31], ['B+', 30], ['A+', 22], ['AB+', 7.5], ['O-', 3.5], ['B-', 3], ['A-', 2.2], ['AB-', 0.8]];
const MALE = ['Ahmed', 'Bilal', 'Hamza', 'Usman', 'Zain', 'Imran', 'Kashif', 'Saad', 'Asad', 'Fahad', 'Danish', 'Faisal', 'Tariq', 'Adeel'];
const FEMALE = ['Fatima', 'Ayesha', 'Hira', 'Sana', 'Maryam', 'Noor', 'Rabia', 'Iqra', 'Mehwish', 'Huma'];

let seq = 0;
const demoPhone = () => '0399' + String(1000000 + seq++).slice(-7);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
function pickBlood() {
  let r = Math.random() * 100;
  for (const [g, w] of WEIGHTS) if ((r -= w) <= 0) return g;
  return 'O+';
}

const rows = [];

function addDonor({ phone, name, blood, city, area, gender = pick(['male', 'male', 'female']), jitter = true, lastDonated = null, lastAsked = null }) {
  const [aname, lat, lng] = AREAS[city].find((a) => a[0] === area) || pick(AREAS[city]);
  const j = () => (jitter ? (Math.random() - 0.5) * 0.01 : 0); // ~±500 m
  rows.push([hashPhone(phone), encrypt(phone), name, blood, city, aname, lat + j(), lng + j(), lastDonated, lastAsked, now(), gender]);
}

export async function seed() {
  const { rows: [{ n }] } = await pool.query('SELECT COUNT(*)::int AS n FROM donors');
  if (n > 0) return;
  rows.length = 0;

  // Named demo donors used in the simulator (never asked before, so they come first in rotation).
  addDonor({ phone: '03991110001', name: 'Ali', gender: 'male', blood: 'B+', city: 'islamabad', area: 'G-9', jitter: false });
  addDonor({ phone: '03991110002', name: 'Sara', gender: 'female', blood: 'B+', city: 'islamabad', area: 'F-8', jitter: false });
  addDonor({ phone: '03991110003', name: 'Usman', gender: 'male', blood: 'O+', city: 'islamabad', area: 'G-8', jitter: false });

  // 400 random synthetic donors across cities.
  const cities = Object.keys(AREAS);
  for (let i = 0; i < 400; i++) {
    const city = pick(cities);
    const donatedDaysAgo = Math.random() < 0.3 ? Math.floor(Math.random() * 200) : null;
    const gender = Math.random() < 0.7 ? 'male' : 'female';
    addDonor({
      phone: demoPhone(),
      gender,
      name: pick(gender === 'male' ? MALE : FEMALE),
      blood: pickBlood(),
      city,
      area: pick(AREAS[city])[0],
      lastDonated: donatedDaysAgo === null ? null : now() - donatedDaysAgo * DAY,
      lastAsked: now() - Math.floor(1 + Math.random() * 60) * DAY,
    });
  }

  // One multi-row insert (fast over the network).
  const params = [], values = [];
  rows.forEach((r, i) => {
    values.push(`(${r.map((_, k) => '$' + (i * 12 + k + 1)).join(', ')}, 1)`);
    params.push(...r);
  });
  await pool.query(
    `INSERT INTO donors (phone_hash, phone_enc, name, blood, city, area, lat, lng, last_donated, last_asked, created, gender, synthetic)
     VALUES ${values.join(', ')} ON CONFLICT (phone_hash) DO NOTHING`, params);

  // One thalassemia patient, due in 10 days (outside the 3-day window, so it does not trigger at startup).
  const [hname, , hlat, hlng] = HOSPITALS.islamabad[0];
  await pool.query(
    `INSERT INTO patients (name, guardian_hash, guardian_enc, blood, city, hospital, lat, lng, interval_days, next_due, synthetic)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1)`,
    ['Ayan (thalassemia)', hashPhone('03991119999'), encrypt('03991119999'), 'B+', 'islamabad', hname, hlat, hlng, 21, now() + 10 * DAY]);

  console.log('[seed] synthetic donors and demo patient added');
}
