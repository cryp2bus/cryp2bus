import { expect, test } from '@playwright/test';
import { api, apiSessionViaAdminLink, apiStaffSession, env, loadState, login, rpcAs } from '../lib.js';

// Support requests (client cabinet ↔ back office) and the back-office Analytics page.
// Client opens a request → ops replies (status moves to In progress) → ops marks it resolved → client sees the reply.
// RLS: another company cannot read the request; clients cannot read analytics.
const SHOTS = process.env.C2B_E2E_SHOTS || '/workspace/c2b-arch/shots';
let state;
test.beforeAll(() => { state = loadState(); });

test('client opens a support request, ops replies and resolves it', async ({ browser }) => {
  const subject = 'Payout question ' + state.run;
  const cctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const client = await cctx.newPage();
  await login(client, state.users.seller, state);
  await client.getByRole('link', { name: 'Support' }).first().click();
  await expect(client).toHaveURL(/\/app\/support/);
  await client.getByTestId('support-new').click();
  await client.selectOption('#sup-topic', 'payment');
  await client.fill('#sup-subject', subject);
  await client.fill('#sup-body', 'Our payout from yesterday has not arrived yet. Could you check it?');
  await client.getByRole('button', { name: 'Send to support' }).click();
  const detail = client.getByTestId('support-detail');
  await expect(detail).toBeVisible();
  await expect(detail).toContainText('SUP-');
  await expect(client.getByTestId('support-list')).toContainText(subject);
  await expect(client.getByTestId('support-list')).toContainText('New');

  const octx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const ops = await octx.newPage();
  await login(ops, state.users.ops, state);
  await ops.goto('app/admin/support');
  await ops.fill('#support-search', subject);
  await ops.getByTestId('support-list').getByText(subject).click();
  const od = ops.getByTestId('support-detail');
  await expect(od).toContainText('Payout or incoming payment');
  await expect(od.getByTestId('support-message')).toHaveCount(1);
  await ops.fill('#support-reply', 'Thanks, we are checking it with the bank and will update you today.');
  await ops.getByTestId('support-send').click();
  await expect(od.getByTestId('support-message')).toHaveCount(2);
  await expect(ops.getByTestId('support-list')).toContainText('In progress');
  await ops.getByTestId('support-resolve').click();
  await ops.getByRole('tab', { name: /^All/ }).click();
  await expect(ops.getByTestId('support-list')).toContainText('Resolved');
  await ops.screenshot({ path: SHOTS + '/test-v6-support-admin.png', fullPage: false });

  await client.reload();
  await expect(client.getByTestId('support-detail')).toContainText('Cryp2bus team');
  await expect(client.getByTestId('support-detail')).toContainText('Marked as resolved');
  await client.screenshot({ path: SHOTS + '/test-v6-support-client.png', fullPage: false });
  // a client reply reopens the request
  await client.fill('#support-reply', 'Received now, thank you.');
  await client.getByTestId('support-send').click();
  await expect(client.getByTestId('support-detail').getByTestId('support-message')).toHaveCount(3);
  await client.reload();
  await expect(client.getByTestId('support-list')).toContainText('New');
  await cctx.close();
  await octx.close();
});

test('support RLS: another company cannot read or reply', async () => {
  const { url, anon } = env();
  const seller = await apiSessionViaAdminLink(state.users.seller.email);
  const mine = await api('GET', url + '/rest/v1/c2b_support_tickets?select=id,company_id', anon, undefined, seller);
  expect(mine.length).toBeGreaterThan(0);
  const buyer = await apiSessionViaAdminLink(state.users.buyer.email);
  const theirs = await api('GET', url + '/rest/v1/c2b_support_tickets?select=id&id=eq.' + mine[0].id, anon, undefined, buyer);
  expect(theirs).toHaveLength(0);
  const reply = await rpcAs(buyer, 'c2b_support_reply', { p_ticket: mine[0].id, p_body: 'not mine' });
  expect(reply.status).toBeGreaterThanOrEqual(400);
  const status = await rpcAs(seller, 'c2b_admin_support_set_status', { p_ticket: mine[0].id, p_status: 'resolved' });
  expect(status.status).toBeGreaterThanOrEqual(400);
  // leave the e2e request resolved so the TEST back office queue shows only the demo requests as open
  const opsToken = await apiStaffSession(state.users.ops);
  for (const t of mine) {
    const done = await rpcAs(opsToken, 'c2b_admin_support_set_status', { p_ticket: t.id, p_status: 'resolved' });
    expect(done.status).toBe(200);
  }
});

test('analytics page for staff; RPC refused to clients', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const ops = await ctx.newPage();
  await login(ops, state.users.ops, state);
  await ops.getByRole('link', { name: 'Analytics' }).click();
  await expect(ops.getByTestId('analytics-page')).toBeVisible();
  await expect(ops.getByTestId('kpi-leads-7')).toBeVisible();
  await expect(ops.getByTestId('analytics-daily')).toBeVisible();
  await expect(ops.getByTestId('analytics-companies')).toContainText('Approved');
  await expect(ops.getByTestId('kpi-support')).toBeVisible();
  await ops.selectOption('#analytics-days', '7');
  await expect(ops.getByText('Leads per day · last 7 days')).toBeVisible();
  await ops.selectOption('#analytics-days', '30');
  await expect(ops.getByText('Leads per day · last 30 days')).toBeVisible();
  await ops.screenshot({ path: SHOTS + '/test-v6-analytics.png', fullPage: true });
  await ctx.close();

  const opsToken = await apiStaffSession(state.users.ops);
  const ok = await rpcAs(opsToken, 'c2b_admin_analytics', { p_days: 30 });
  expect(ok.status).toBe(200);
  const body = JSON.parse(ok.body);
  expect(body.leads.daily).toHaveLength(30);
  expect(body.support.created_period).toBeGreaterThan(0);
  const clientToken = await apiSessionViaAdminLink(state.users.seller.email);
  const no = await rpcAs(clientToken, 'c2b_admin_analytics', { p_days: 30 });
  expect(no.status).toBeGreaterThanOrEqual(400);
});
