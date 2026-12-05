// Forgiving text matching: lowercase, drop punctuation, allow small spelling mistakes.
import { CITIES, AREAS, HOSPITALS } from './places.js';

export const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function lev(a, b) {
  if (a === b) return 0;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

// Score 0..1 for how well user text matches one candidate name/alias.
function score(input, candidate) {
  const a = norm(input), b = norm(candidate);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 3 && (b.startsWith(a) || a.startsWith(b))) return 0.9;
  if (a.length >= 4 && (b.includes(a) || a.includes(b))) return 0.8;
  const d = lev(a, b);
  const allowed = b.length <= 4 ? 1 : 2;
  return d <= allowed ? 0.75 - d * 0.1 : 0;
}

function best(input, items, namesOf) {
  const scored = items
    .map((it) => ({ it, s: Math.max(...namesOf(it).map((n) => score(input, n))) }))
    .filter((x) => x.s > 0)
    .sort((x, y) => y.s - x.s);
  return scored;
}

export function matchCity(input) {
  const r = best(input, Object.entries(CITIES), ([key, c]) => [key, c.name, ...c.aliases]);
  return r.length ? r[0].it[0] : null;
}

export function matchArea(cityKey, input) {
  const r = best(input, AREAS[cityKey] || [], ([name]) => [name]);
  if (!r.length) return null;
  const [name, lat, lng] = r[0].it;
  return { name, lat, lng };
}

// Returns { hospital } on a clear match, { options: [...] } when ambiguous, or {} when not found.
export function matchHospital(cityKey, input) {
  const r = best(input, HOSPITALS[cityKey] || [], ([name, aliases]) => [name, ...aliases]);
  if (!r.length) return {};
  const toObj = ([name, , lat, lng]) => ({ name, lat, lng });
  const top = r[0].s;
  const close = r.filter((x) => top - x.s < 0.1);
  if (close.length === 1 || top === 1) return { hospital: toObj(r[0].it) };
  return { options: close.slice(0, 4).map((x) => toObj(x.it)) };
}

export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

// Accepts "B+", "b+ve", "B pos", "Bpositive", "O neg" ...
export function parseBloodGroup(text) {
  const t = String(text).toUpperCase().replace(/\s+/g, ' ');
  const m = t.match(/\b(AB|A|B|O)\s*(\+|-|POSITIVE|NEGATIVE|POS|NEG|\+VE|-VE|VE)?(?=\s|,|$)/);
  if (!m || !m[2]) return null;
  const sign = /^\+|POS/.test(m[2]) ? '+' : /^-|NEG/.test(m[2]) ? '-' : null;
  if (!sign) return null;
  return { group: m[1] + sign, rest: (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length)).trim() };
}
