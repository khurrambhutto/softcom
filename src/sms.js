// Outgoing messages. Every message is logged (with a hashed phone) so the simulator can show it.
// MESSAGING=sim       -> only logged (default)
// MESSAGING=sms       -> sent as SMS through the Android "SMS Gateway" app (cloud mode)
// MESSAGING=whatsapp  -> sent through the WhatsApp Cloud API
import { stmt, now } from './db.js';
import { hashPhone, maskPhone, normalizePhone } from './secure.js';

export const MODE = process.env.MESSAGING || process.env.SMS_MODE || 'sim';

const insertMsg = stmt(
  'INSERT INTO messages (phone_hash, phone_masked, direction, text, ts) VALUES (?, ?, ?, ?, ?)'
);

// Demo numbers use the unallocated 0399 prefix and never receive a real message.
export const isDemoNumber = (phone) => normalizePhone(phone).startsWith('0399');
const intl = (phone) => { const p = normalizePhone(phone); return p.startsWith('0') ? '92' + p.slice(1) : p.replace(/^\+/, ''); };

export async function logIncoming(phone, text) {
  await insertMsg.run(hashPhone(phone), maskPhone(phone), 'in', text, now());
}

export async function sendSms(phone, text, { synthetic = false } = {}) {
  await insertMsg.run(hashPhone(phone), maskPhone(phone), 'out', text, now());
  if (MODE === 'sim' || synthetic || isDemoNumber(phone)) return;
  try {
    if (MODE === 'whatsapp') await whatsappSend(phone, text);
    else await gatewaySend(phone, text);
  } catch (e) {
    console.error(`[${MODE}] send failed:`, e.message);
  }
}

// SMS Gateway for Android (capcom6), cloud mode: https://sms-gate.app
async function gatewaySend(phone, text) {
  const url = (process.env.GATEWAY_URL || 'https://api.sms-gate.app/3rdparty/v1') + '/message';
  const auth = Buffer.from(`${process.env.GATEWAY_USER}:${process.env.GATEWAY_PASS}`).toString('base64');
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
    body: JSON.stringify({ textMessage: { text }, phoneNumbers: ['+' + intl(phone)] }),
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
}

// WhatsApp Cloud API. Free-form text only reaches people who messaged us in the last 24 h;
// otherwise WhatsApp requires an approved template (WA_TEMPLATE), sent with the text as its one parameter.
async function whatsappSend(phone, text) {
  const url = `https://graph.facebook.com/v21.0/${process.env.WA_PHONE_NUMBER_ID}/messages`;
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.WA_TOKEN}` };
  const body = { messaging_product: 'whatsapp', to: intl(phone), type: 'text', text: { body: text } };
  let res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!res.ok && process.env.WA_TEMPLATE) {
    res = await fetch(url, {
      method: 'POST', headers,
      body: JSON.stringify({
        messaging_product: 'whatsapp', to: intl(phone), type: 'template',
        template: { name: process.env.WA_TEMPLATE, language: { code: process.env.WA_TEMPLATE_LANG || 'en' },
          components: [{ type: 'body', parameters: [{ type: 'text', text: text.slice(0, 1000) }] }] },
      }),
    });
  }
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
}
