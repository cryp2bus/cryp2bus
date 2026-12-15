import { env } from './lib.js';

// TEST hygiene after every run: remove the synthetic data of e2e runs (e2e-*@example.test accounts, their companies,
// deals, leads, trades and log-only e-mails) via the TEST-only RPC c2b_test_cleanup (supabase/seed/test_cleanup_fn.sql).
// The demo set stays. A failure here never fails the run.
export default async function teardown() {
  if (process.env.C2B_E2E_KEEP_DATA === '1') return;
  try {
    const { url, service } = env();
    const res = await fetch(url + '/rest/v1/rpc/c2b_test_cleanup', {
      method: 'POST',
      headers: { apikey: service, Authorization: 'Bearer ' + service, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_hours: 0, p_dry_run: false }),
    });
    const body = await res.text();
    console.log('[teardown] TEST cleanup', res.status, res.ok ? body : body.slice(0, 200));
  } catch (e) {
    console.log('[teardown] TEST cleanup skipped:', e.message);
  }
}
