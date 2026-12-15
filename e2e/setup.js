import fs from 'node:fs';
import { STATE_FILE, api, apiSessionViaAdminLink, env, totp } from './lib.js';

// Creates fresh per-run users and fixtures on the TEST project with the service key.
// Staff get TOTP enrolled; clients get approved companies with approved accounts.
export default async function setup() {
  const { url, service, anon } = env();
  const run = Date.now().toString(36);
  const password = `E2e-${run}-Pass9x`;
  const mk = (who) => ({ email: `e2e-${run}-${who}@example.test`, password });
  // TEST hygiene: staff accounts from earlier runs stay in c2b_admins and every staff e-mail fans out to all of
  // them (log-only on TEST, but it floods the outbox). Remove e2e staff older than 6 hours (synthetic accounts only).
  const cutoff = new Date(Date.now() - 6 * 3600 * 1000).toISOString();
  const old = await api('GET', `${url}/rest/v1/c2b_admins?select=user_id&email=like.e2e-*@example.test&created_at=lt.${cutoff}`, service);
  for (let i = 0; i < old.length; i += 50) {
    const ids = old.slice(i, i + 50).map((a) => a.user_id).join(',');
    await api('DELETE', `${url}/rest/v1/c2b_staff_roles?user_id=in.(${ids})`, service);
    await api('DELETE', `${url}/rest/v1/c2b_admins?user_id=in.(${ids})`, service);
  }
  // Synthetic data of earlier runs (if a teardown did not run): TEST-only RPC, see supabase/seed/test_cleanup_fn.sql.
  await fetch(`${url}/rest/v1/rpc/c2b_test_cleanup`, {
    method: 'POST', headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_hours: 6, p_dry_run: false }),
  }).catch(() => {});
  const users = { seller: mk('seller'), buyer: mk('buyer'), ops: mk('ops'), comp1: mk('comp1'), comp2: mk('comp2'), admin: mk('admin'), signup: mk('signup') };
  for (const [who, u] of Object.entries(users)) {
    if (who === 'signup') continue;
    const created = await api('POST', `${url}/auth/v1/admin/users`, service, { email: u.email, password: u.password, email_confirm: true });
    u.id = created.id;
  }
  const roles = { ops: 'ops', comp1: 'compliance', comp2: 'compliance', admin: 'admin' };
  const enrolledStep = {};
  for (const [who, role] of Object.entries(roles)) {
    const u = users[who];
    await api('POST', `${url}/rest/v1/c2b_admins`, service, { user_id: u.id, email: u.email });
    await api('DELETE', `${url}/rest/v1/c2b_staff_roles?user_id=eq.${u.id}&role=neq.${role}`, service);
    const session = { access_token: await apiSessionViaAdminLink(u.email) };
    const factor = await api('POST', `${url}/auth/v1/factors`, anon, { factor_type: 'totp', friendly_name: 'e2e' }, session.access_token);
    const challenge = await api('POST', `${url}/auth/v1/factors/${factor.id}/challenge`, anon, {}, session.access_token);
    await api('POST', `${url}/auth/v1/factors/${factor.id}/verify`, anon, { challenge_id: challenge.id, code: totp(factor.totp.secret) }, session.access_token);
    enrolledStep[u.email] = Math.floor(Date.now() / 30000);
    u.totp = factor.totp.secret;
  }
  const companies = {};
  for (const who of ['seller', 'buyer']) {
    const u = users[who];
    const [c] = await api('POST', `${url}/rest/v1/c2b_companies`, service,
      { legal_name: `E2E ${who === 'seller' ? 'Seller' : 'Buyer'} ${run} GmbH`, owner_id: u.id, owner_email: u.email, status: 'approved' });
    companies[who] = c.id;
    await api('POST', `${url}/rest/v1/c2b_beneficiaries`, service, [
      { company_id: c.id, created_by: u.id, kind: 'iban', label: `E2E EUR ${who}`, holder_name: c.legal_name, is_own: true, network: '', address: '', iban: 'DE89370400440532013000', status: 'approved' },
      { company_id: c.id, created_by: u.id, kind: 'wallet', label: `E2E BTC ${who}`, holder_name: c.legal_name, is_own: true, network: 'Bitcoin', address: `bc1qe2e${who}${run}`.padEnd(42, '0'), iban: '', status: 'approved' },
    ]);
  }
  fs.writeFileSync(STATE_FILE, JSON.stringify({ run, users, companies, enrolledStep }, null, 2), { mode: 0o600 });
}
