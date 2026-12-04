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
  // Real managed widget: it shows a checkbox that a person (or a headed browser) clicks.
  // Managed mode often passes without a click; otherwise click the checkbox, retrying a few times.
  const hasToken = () => page.evaluate(() => Boolean(document.querySelector('input[name="cf-turnstile-response"]')?.value));
  const deadline = Date.now() + 45_000;
  let clicks = 0;
  while (Date.now() < deadline) {
    if (await hasToken()) return;
    if (clicks < 4) {
      await clickTurnstile(page);
      clicks++;
    }
    await page.waitForTimeout(3000);
  }
  throw new Error('Turnstile did not produce a token (needs a human click on the checkbox?)');
}

/** Password sign-in plus TOTP step-up, so the API token is aal2 (staff functions require aal2). TEST only. */
export async function apiStaffSession(user) {
  const { url, anon } = env();
  const s = { access_token: await apiSessionViaAdminLink(user.email) };
  if (!user.totp) return s.access_token;
  const me = await api('GET', `${url}/auth/v1/user`, anon, undefined, s.access_token);
  const factor = (me.factors || []).find((f) => f.factor_type === 'totp' && f.status === 'verified');
  const ch = await api('POST', `${url}/auth/v1/factors/${factor.id}/challenge`, anon, {}, s.access_token);
  const v = await api('POST', `${url}/auth/v1/factors/${factor.id}/verify`, anon, { challenge_id: ch.id, code: await freshTotp(user.totp) }, s.access_token);
  return v.access_token;
}

export async function rpcAs(token, fn, args) {
  const { url, anon } = env();
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: anon, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  return { status: res.status, body: await res.text() };
}

/**
 * Session for an existing TEST user without a captcha token: the TEST service key generates a magic-link
 * token hash (admin API) and it is verified. Used for fixture setup and API-level checks since the real
 * Turnstile widget (4 Dec 2026) no longer accepts Cloudflare's dummy token. Browser logins still go
 * through the widget. TEST only (env() refuses PROD).
 */
export async function apiSessionViaAdminLink(email) {
  const { url, service, anon } = env();
  const link = await api('POST', `${url}/auth/v1/admin/generate_link`, service, { type: 'magiclink', email });
  const hashed = link.hashed_token || link.properties?.hashed_token;
  const s = await api('POST', `${url}/auth/v1/verify`, anon, { type: 'magiclink', token_hash: hashed });
  return s.access_token;
}

/** Clicks the Turnstile checkbox (managed widget) when it has not produced a token yet. */
export async function clickTurnstile(page) {
  const widget = page.getByTestId('turnstile').first();
  if ((await widget.count()) === 0) return;
  const has = await page.evaluate(() => Boolean(document.querySelector('input[name="cf-turnstile-response"]')?.value));
  if (has) return;
  const box = await widget.boundingBox();
  if (box) await page.mouse.click(box.x + 22, box.y + Math.min(box.height, 71) / 2);
}
