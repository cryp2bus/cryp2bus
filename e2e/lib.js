import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const STATE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '.state.json');
const PROD_REF = 'kcctcxoqtairukyjxblm';

export function env() {
  const url = (process.env.C2B_E2E_SUPABASE_URL || '').replace(/\/$/, '');
  const service = process.env.C2B_E2E_SERVICE_KEY || '';
  const anon = process.env.C2B_E2E_ANON_KEY || '';
  if (!url || !service || !anon) throw new Error('Set C2B_E2E_SUPABASE_URL, C2B_E2E_SERVICE_KEY and C2B_E2E_ANON_KEY (TEST project)');
  if (url.includes(PROD_REF)) throw new Error('Refusing to run e2e against PROD');
  return { url, service, anon };
}

export async function api(method, url, key, body, bearer) {
  const res = await fetch(url, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${bearer || key}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`${method} ${url.replace(/\?.*/, '')} → ${res.status} ${text.slice(0, 300)}`);
  return data;
}

function base32(s) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function totp(secret, step = Math.floor(Date.now() / 30000)) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', base32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 0xf;
  const n = ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
  return n;
}

/** A fresh code, never the same 30-second step twice for one secret (Supabase rejects reuse). */
const usedSteps = {};
export async function freshTotp(secret) {
  for (;;) {
    const step = Math.floor(Date.now() / 30000);
    if (usedSteps[secret] !== step && (Date.now() % 30000) < 27000) {
      usedSteps[secret] = step;
      return totp(secret, step);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

export function loadState() {
  return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
}

export async function login(page, user, state) {
  await page.goto('app/login');
  await page.fill('#email', user.email);
  await page.fill('#password', user.password);
  await waitCaptcha(page);
  await page.click('button[type=submit]');
  if (user.totp) {
    await page.waitForURL(/\/app\/mfa/);
    // the enrolment step in setup used one code; wait for the next step
    if (state?.enrolledStep?.[user.email] === Math.floor(Date.now() / 30000)) await page.waitForTimeout(31000 - (Date.now() % 30000));
    await page.fill('#code', await freshTotp(user.totp));
    await page.click('button[type=submit]');
    await page.waitForURL(/\/app\/admin/);
  } else {
    await page.waitForURL(/\/app\/?$/);
  }
}

/** Wait until the Turnstile widget (if rendered) has produced a token and the submit button is enabled. */
export async function waitCaptcha(page) {
  const widget = page.getByTestId('turnstile');
  if ((await widget.count()) === 0) return;
  await page.waitForFunction(() => {
    const el = document.querySelector('input[name="cf-turnstile-response"]');
    return el && el.value && el.value.length > 0;
  }, null, { timeout: 30_000 });
}
