// Postgres (Neon). Connection string comes from DATABASE_URL (never hardcoded).
import pg from 'pg';

pg.types.setTypeParser(20, Number); // BIGINT -> JS number (our timestamps are ms)

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set (see .env)');
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });

// Write SQL with "?" placeholders; converted to $1, $2 ... for Postgres.
const toPg = (sql) => { let i = 0; return sql.replace(/\?/g, () => '$' + ++i); };
export const stmt = (sql) => {
  const text = toPg(sql);
  return {
    get: async (...p) => (await pool.query(text, p)).rows[0],
    all: async (...p) => (await pool.query(text, p)).rows,
    run: async (...p) => pool.query(text, p),
  };
};

export async function migrate() {
  await pool.query(`
CREATE TABLE IF NOT EXISTS donors (
  id SERIAL PRIMARY KEY,
  phone_hash TEXT UNIQUE NOT NULL,
  phone_enc TEXT NOT NULL,
  name TEXT,
  blood TEXT NOT NULL,
  city TEXT NOT NULL,
  area TEXT,
  lat DOUBLE PRECISION, lng DOUBLE PRECISION,
  last_donated BIGINT,
  last_asked BIGINT,
  synthetic INTEGER DEFAULT 0,
  created BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS requests (
  code TEXT PRIMARY KEY,
  requester_hash TEXT NOT NULL,
  requester_enc TEXT NOT NULL,
  blood TEXT NOT NULL,
  city TEXT NOT NULL,
  area TEXT,
  hospital TEXT,
  lat DOUBLE PRECISION, lng DOUBLE PRECISION,
  urgency TEXT NOT NULL,
  status TEXT NOT NULL,
  donor_id INTEGER,
  patient_id INTEGER,
  created BIGINT NOT NULL,
  updated BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS asks (
  code TEXT NOT NULL,
  donor_id INTEGER NOT NULL,
  status TEXT NOT NULL,
  distance_km DOUBLE PRECISION,
  asked_at BIGINT NOT NULL,
  PRIMARY KEY (code, donor_id)
);
CREATE TABLE IF NOT EXISTS pending (
  phone_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  created BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS patients (
  id SERIAL PRIMARY KEY,
  name TEXT,
  guardian_hash TEXT NOT NULL,
  guardian_enc TEXT NOT NULL,
  blood TEXT NOT NULL,
  city TEXT NOT NULL,
  hospital TEXT NOT NULL,
  lat DOUBLE PRECISION, lng DOUBLE PRECISION,
  interval_days INTEGER NOT NULL,
  next_due BIGINT NOT NULL,
  synthetic INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  phone_hash TEXT NOT NULL,
  phone_masked TEXT NOT NULL,
  direction TEXT NOT NULL,
  text TEXT NOT NULL,
  ts BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msg_phone ON messages(phone_hash, id);
ALTER TABLE donors ADD COLUMN IF NOT EXISTS gender TEXT;
ALTER TABLE donors ADD COLUMN IF NOT EXISTS consent_at BIGINT;
ALTER TABLE donors ADD COLUMN IF NOT EXISTS channel TEXT;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS token TEXT;
CREATE INDEX IF NOT EXISTS idx_donor_match ON donors(city, blood);
`);
}

export async function resetAll() {
  await pool.query('TRUNCATE donors, requests, asks, pending, patients, messages RESTART IDENTITY');
}

export const now = () => Date.now();
export const DAY = 24 * 60 * 60 * 1000;
