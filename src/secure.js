// Phone numbers are never stored in plaintext.
// - hashPhone: HMAC for lookups (same number -> same hash)
// - encrypt/decrypt: AES-256-GCM so we can still send SMS to the number
import crypto from 'node:crypto';

let secret = process.env.APP_SECRET;
if (!secret) {
  secret = 'dev-only-secret-change-me';
  console.warn('[secure] APP_SECRET not set: using a dev-only key. Set APP_SECRET in production.');
}
const key = crypto.createHash('sha256').update(secret).digest();

export function normalizePhone(p) {
  let d = String(p || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+92')) d = '0' + d.slice(3);
  else if (d.startsWith('92') && d.length === 12) d = '0' + d.slice(2);
  else if (d.startsWith('3') && d.length === 10) d = '0' + d;
  return d;
}

export const hashPhone = (p) => crypto.createHmac('sha256', key).update(normalizePhone(p)).digest('hex');

export function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}

export function decrypt(b64) {
  const buf = Buffer.from(b64, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
}

// For logs and dashboards: 0300-***-4567
export const maskPhone = (p) => {
  const n = normalizePhone(p);
  return n.length >= 7 ? `${n.slice(0, 4)}-***-${n.slice(-4)}` : '***';
};
