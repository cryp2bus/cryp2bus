import { expect, test } from '@playwright/test';
import { apiSessionViaAdminLink, apiStaffSession, loadState, login, rpcAs } from '../lib.js';

// Back office (15 Dec 2026): overview queues with age, search + pagination in lists, Commission & turnover report,
// funnel and SLA metrics in Analytics. Staff RPCs are refused to clients.
const SHOTS = process.env.C2B_E2E_SHOTS || '/workspace/c2b-arch/shots';
let state;
test.beforeAll(() => { state = loadState(); });

test('overview shows every queue with the oldest age and links to the list', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const ops = await ctx.newPage();
  await login(ops, state.users.ops, state);
  for (const id of ['ov-leads', 'ov-kyb', 'ov-kyt', 'ov-beneficiaries', 'ov-quote', 'ov-execute', 'ov-confirm', 'ov-support', 'ov-disputes', 'ov-fees']) {
    await expect(ops.getByTestId(id)).toBeVisible();
  }
  await expect(ops.getByTestId('ov-kyb')).toContainText(/oldest waiting|nothing waiting/);
  await ops.screenshot({ path: SHOTS + '/test-v7-overview.png', fullPage: true });
  await ops.getByTestId('ov-kyb').click();
  await expect(ops).toHaveURL(/\/app\/admin\/companies\?status=submitted/);
  await ctx.close();
});

test('companies and audit log: search and pagination', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const ops = await ctx.newPage();
  await login(ops, state.users.ops, state);
  await ops.goto('app/admin/companies?status=all');
  await expect(ops.getByTestId('pager')).toBeVisible();
  await ops.fill('#company-search', state.run);
  const list = ops.getByTestId('companies-list');
  await expect(list).toContainText('E2E Seller ' + state.run);
  await expect(list).toContainText('E2E Buyer ' + state.run);
  await expect(ops.getByTestId('pager')).toContainText(/of \d+/);
  await expect(ops).toHaveURL(new RegExp('q=' + state.run));
  await ops.fill('#company-search', 'E2E Seller ' + state.run);
  await expect(ops.getByTestId('pager')).toContainText('1–1 of 1');
  await expect(list).not.toContainText('E2E Buyer ' + state.run);
  await expect(ops.getByTestId('companies-export')).toBeEnabled();
  await ops.fill('#company-search', 'no-such-company-' + state.run);
  await expect(ops.getByText('No companies match the search.')).toBeVisible();

  await ops.goto('app/admin/audit');
  await expect(ops.getByTestId('pager')).toBeVisible();
  await ops.fill('#audit-search', state.users.ops.email);
  await expect(ops.getByTestId('pager')).toBeVisible();
  await ctx.close();
});

test('commission report and funnel/SLA analytics for staff; refused to clients', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1100 } });
  const ops = await ctx.newPage();
  await login(ops, state.users.ops, state);
  await ops.getByRole('link', { name: 'Commission' }).click();
  await expect(ops.getByTestId('commission-page')).toBeVisible();
  await expect(ops.getByTestId('kpi-fee')).toBeVisible();
  await expect(ops.getByTestId('kpi-turnover')).toBeVisible();
  await ops.selectOption('#commission-period', '90');
  await expect(ops.getByTestId('commission-page')).toBeVisible();
  await ops.selectOption('#commission-period', 'custom');
  await expect(ops.locator('#commission-from')).toBeVisible();
  await ops.screenshot({ path: SHOTS + '/test-v7-commission.png', fullPage: true });

  await ops.getByRole('link', { name: 'Analytics' }).click();
  await expect(ops.getByTestId('analytics-funnel-sla')).toBeVisible();
  await expect(ops.getByTestId('sla-support-first')).toBeVisible();
  await expect(ops.getByTestId('sla-onboard')).toBeVisible();
  await ops.screenshot({ path: SHOTS + '/test-v7-analytics-funnel.png', fullPage: true });
  await ctx.close();

  const opsToken = await apiStaffSession(state.users.ops);
  const today = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - 89 * 86400000).toISOString().slice(0, 10);
  const c = await rpcAs(opsToken, 'c2b_admin_commission', { p_from: from, p_to: today });
  expect(c.status).toBe(200);
  const cb = JSON.parse(c.body);
  expect(Array.isArray(cb.totals)).toBe(true);
  expect(Array.isArray(cb.rows)).toBe(true);
  const bad = await rpcAs(opsToken, 'c2b_admin_commission', { p_from: today, p_to: from });
  expect(bad.status).toBeGreaterThanOrEqual(400);
  const ov = await rpcAs(opsToken, 'c2b_admin_overview', {});
  expect(ov.status).toBe(200);
  expect(JSON.parse(ov.body).kyb).toHaveProperty('n');
  const f = await rpcAs(opsToken, 'c2b_admin_funnel_sla', { p_days: 90 });
  expect(f.status).toBe(200);
  expect(JSON.parse(f.body).funnel).toHaveProperty('first_deal');

  const clientToken = await apiSessionViaAdminLink(state.users.seller.email);
  for (const [fn, args] of [['c2b_admin_overview', {}], ['c2b_admin_commission', { p_from: from, p_to: today }], ['c2b_admin_funnel_sla', { p_days: 30 }]]) {
    const no = await rpcAs(clientToken, fn, args);
    expect(no.status).toBeGreaterThanOrEqual(400);
  }
});
