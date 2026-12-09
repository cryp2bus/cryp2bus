import { expect, test } from '@playwright/test';
import { waitCaptcha } from '../lib.js';

// Campaign UTM parameters survive a cookie rejection, a reload and SPA navigation to /apply, and reach the
// TEST lead row. fbclid/gclid stay consent-gated. The referring site host is stored in raw.referrer_host.
// TEST only: leads are marked status 'qa' afterwards (the morning CSV excludes qa), nothing is deleted.
const SHOTS = process.env.C2B_E2E_SHOTS || '/workspace/c2b-arch/shots';
const TEST_REF = 'qxymtmbdtlsuiuknpizl';
const run = Date.now().toString(36);

async function sql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${TEST_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.C2B_SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error(`SQL HTTP ${res.status}`);
  return res.json();
}
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

async function leadRow(company) {
  const rows = await sql(`select company, utm_source, utm_medium, utm_campaign, utm_content, utm_term, fbclid, gclid,
    raw->>'referrer_host' as referrer_host, status from cryp2bus.leads where company = ${lit(company)} order by created_at desc limit 1`);
  return rows[0];
}

const stored = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('cryp2bus_utm') || '{}'));

async function spaGo(page, path) {
  // Client-side navigation through React Router (no page load).
  await page.evaluate((p) => {
    window.history.pushState({}, '', p);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

async function fillAndSubmit(page, company) {
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Submit application' }) }).first();
  await form.getByPlaceholder('Acme GmbH').fill(company);
  await form.locator('select').nth(0).selectOption('Germany');
  await form.getByPlaceholder('Jane Smith').fill('QA Tester');
  await form.locator('input[type=email]').fill(`e2e-${run}-utm@example.test`);
  await form.locator('input[type=tel]').fill('+49301234567');
  await form.locator('select').nth(1).selectOption('email');
  await form.locator('input[type=checkbox]').first().check();
  await waitCaptcha(page);
  await form.getByRole('button', { name: 'Submit application' }).click();
  await expect(page.getByText('Application received')).toBeVisible({ timeout: 30_000 });
}

test.afterAll(async () => {
  await sql(`update cryp2bus.leads set status = 'qa' where company like 'QA UTM test%' and email like 'e2e-%-utm@example.test'`);
});

test('reject cookies: UTMs survive reload and SPA navigation to /apply', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await page.goto('./?utm_source=test_src&utm_medium=cpc&utm_campaign=test_camp&utm_content=qa_banner&fbclid=QA_FB_CLICK', { referer: 'https://www.google.com/' });
  await page.getByRole('button', { name: 'Reject all' }).click();
  await expect.poll(async () => (await stored(page)).utm_source).toBe('test_src');
  expect((await stored(page)).fbclid).toBeUndefined();

  await page.reload();
  await expect.poll(async () => (await stored(page)).utm_campaign).toBe('test_camp');

  await spaGo(page, '/cryp2bus-test/apply');
  await expect(page).toHaveURL(/\/apply$/);
  await expect(page.getByRole('button', { name: 'Submit application' })).toBeVisible();

  const company = `QA UTM test reject ${run}`;
  await fillAndSubmit(page, company);
  await page.screenshot({ path: `${SHOTS}/test-v6-utm-reject-submitted.png` });
  await expect.poll(async () => (await leadRow(company))?.utm_source, { timeout: 20_000 }).toBe('test_src');
  const row = await leadRow(company);
  expect(row).toMatchObject({ utm_source: 'test_src', utm_medium: 'cpc', utm_campaign: 'test_camp', utm_content: 'qa_banner', fbclid: null, referrer_host: 'www.google.com' });
  await ctx.close();
});

test('accept cookies: UTMs and click id are kept', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await page.goto('./?utm_source=test_src_ok&utm_medium=social&utm_campaign=test_camp_ok&fbclid=QA_FB_OK');
  await page.getByRole('button', { name: 'Accept all' }).click();
  await page.reload();
  await spaGo(page, '/cryp2bus-test/apply');
  await expect(page.getByRole('button', { name: 'Submit application' })).toBeVisible();
  const company = `QA UTM test accept ${run}`;
  await fillAndSubmit(page, company);
  await expect.poll(async () => (await leadRow(company))?.utm_source, { timeout: 20_000 }).toBe('test_src_ok');
  const row = await leadRow(company);
  expect(row).toMatchObject({ utm_source: 'test_src_ok', utm_medium: 'social', utm_campaign: 'test_camp_ok', fbclid: 'QA_FB_OK' });
  await ctx.close();
});

test('no UTM: lead stored without campaign tags', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await page.goto('./apply');
  const reject = page.getByRole('button', { name: 'Reject all' });
  if (await reject.isVisible().catch(() => false)) await reject.click();
  const company = `QA UTM test none ${run}`;
  await fillAndSubmit(page, company);
  await expect.poll(async () => Boolean(await leadRow(company)), { timeout: 20_000 }).toBe(true);
  const row = await leadRow(company);
  expect(row).toMatchObject({ utm_source: null, utm_medium: null, utm_campaign: null, referrer_host: null });
  expect(await stored(page)).toEqual({});
  await ctx.close();
});
