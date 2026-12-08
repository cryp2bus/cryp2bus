import { expect, test } from '@playwright/test';
import { apiSessionViaAdminLink, apiStaffSession, loadState, login, rpcAs } from '../lib.js';

// Back office → Leads funnel: stage counts for the period, conversion, and the count updates when a lead is added
// and moved. Clients cannot read the funnel.
const SHOTS = process.env.C2B_E2E_SHOTS || '/workspace/c2b-arch/shots';
let state;
test.beforeAll(() => { state = loadState(); });

const num = async (page, stage) => Number((await page.getByTestId(`funnel-${stage}`).locator('p').nth(1).textContent()).trim());

test('funnel shows stage counts and follows the pipeline', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const ops = await ctx.newPage();
  await login(ops, state.users.ops, state);
  await ops.goto('app/admin/leads');
  await expect(ops.getByTestId('leads-funnel')).toBeVisible();
  const before = { new: await num(ops, 'new'), contacted: await num(ops, 'contacted') };

  await ops.getByTestId('leads-add').click();
  await ops.fill('#nl-company', `Funnel Lead ${state.run} BV`);
  await ops.fill('#nl-email', `e2e-${state.run}-funnel@example.test`);
  await ops.getByRole('button', { name: 'Save lead' }).click();
  await expect(ops.getByTestId('lead-detail').getByText(`Funnel Lead ${state.run} BV`)).toBeVisible();
  await expect.poll(() => num(ops, 'new')).toBe(before.new + 1);

  await ops.selectOption('#lead-next', 'contacted');
  await ops.getByRole('button', { name: 'Update status' }).click();
  await expect(ops.getByTestId('lead-history')).toContainText('Contacted');
  await expect.poll(() => num(ops, 'contacted')).toBe(before.contacted + 1);
  await expect(ops.getByTestId('funnel-contacted')).toContainText('of previous');

  await ops.selectOption('#funnel-days', '7');
  await expect(ops.getByTestId('funnel-new')).toContainText('in 7 days');
  // the lead detail scrolls the page; scroll back to the top (the funnel sits above the list) before the screenshot
  await ops.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
  await ops.waitForTimeout(400);
  await ops.screenshot({ path: `${SHOTS}/test-v5-leads-funnel.png`, fullPage: false });
  await ctx.close();
});

test('funnel RPC: staff yes, client no', async () => {
  const opsToken = await apiStaffSession(state.users.ops);
  const ok = await rpcAs(opsToken, 'c2b_admin_leads_funnel', { p_days: 30 });
  expect(ok.status).toBe(200);
  expect(JSON.parse(ok.body).reached.new).toBeGreaterThan(0);
  const clientToken = await apiSessionViaAdminLink(state.users.seller.email);
  const no = await rpcAs(clientToken, 'c2b_admin_leads_funnel', { p_days: 30 });
  expect(no.status).toBeGreaterThanOrEqual(400);
});
