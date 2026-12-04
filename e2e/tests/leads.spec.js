import { expect, test } from '@playwright/test';
import { api, apiSessionViaAdminLink, apiStaffSession, env, loadState, login, rpcAs } from '../lib.js';

// Back office "Leads" on TEST: staff adds a lead, moves it through the pipeline, writes a note, assigns it,
// invites it to the cabinet (invitation queued in the outbox, log-only on TEST), exports CSV.
// Clients cannot use the lead RPCs.
test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.C2B_E2E_SHOTS || '/workspace/c2b-arch/shots';
let state;
const pages = {};
let leadId;

test.beforeAll(() => { state = loadState(); });
test.afterAll(async () => { for (const p of Object.values(pages)) await p.context().close(); });

async function as(browser, who) {
  if (pages[who]) return pages[who];
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  await login(page, state.users[who], state);
  pages[who] = page;
  return page;
}

test('staff adds a lead and works it in the back office', async ({ browser }) => {
  const ops = await as(browser, 'ops');
  await ops.goto('app/admin/leads');
  await expect(ops.getByRole('heading', { name: 'Leads', exact: true })).toBeVisible();
  await ops.getByTestId('leads-add').click();
  const company = `E2E Lead ${state.run} Ltd`;
  await ops.fill('#nl-company', company);
  await ops.fill('#nl-email', `e2e-${state.run}-leadcontact@example.test`);
  await ops.fill('#nl-name', 'E2E Contact');
  await ops.fill('#nl-country', 'Germany');
  await ops.getByRole('button', { name: 'Save lead' }).click();
  const detail = ops.getByTestId('lead-detail');
  await expect(detail.getByText(company)).toBeVisible();
  leadId = new URL(ops.url()).searchParams.get('lead');
  expect(leadId).toBeTruthy();

  // note
  await detail.locator('#lead-note').fill('Called, wants USDT payouts to suppliers');
  await detail.getByRole('button', { name: 'Add note' }).click();
  await expect(ops.getByTestId('lead-notes')).toContainText('wants USDT payouts');

  // status new -> contacted
  await detail.locator('#lead-next').selectOption('contacted');
  await detail.locator('#lead-status-note').fill('Intro call done');
  await detail.getByRole('button', { name: 'Update status' }).click();
  await expect(ops.getByTestId('lead-history')).toContainText('Contacted');

  // assignee: the ops user itself
  await detail.locator('#lead-assignee').selectOption(state.users.ops.id);
  await expect(detail.locator('#lead-assignee')).toHaveValue(state.users.ops.id);

  // invite to cabinet
  await ops.getByTestId('lead-invite').click();
  await expect(detail.getByText(/^Invitation (with a personal sign-in link|queued with the cabinet sign-up link) queued/)).toBeVisible();
  await expect(detail.getByText('Invited').first()).toBeVisible();
  await expect(ops.getByTestId('lead-history')).toContainText('Invited');
  await ops.screenshot({ path: `${SHOTS}/test-v4-leads-detail.png`, fullPage: true });

  // CSV export of the current list
  const download = ops.waitForEvent('download');
  await ops.getByTestId('leads-export').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^cryp2bus-leads-\d{4}-\d{2}-\d{2}\.csv$/);
});

test('invitation is queued in the outbox and processed in log mode', async () => {
  const { url, service } = env();
  const rows = await api('GET', `${url}/rest/v1/c2b_notifications?select=id,status,audience,template,to_email,body&entity_id=eq.${leadId}&template=eq.lead.invited`, service);
  expect(rows.length).toBe(1);
  expect(rows[0].audience).toBe('invite');
  expect(['logged', 'queued']).toContain(rows[0].status);
  expect(rows[0].body).toMatch(/https:\/\//);
});

test('clients cannot read or change leads', async ({ browser }) => {
  const clientToken = await apiSessionViaAdminLink(state.users.buyer.email);
  for (const [fn, args] of [
    ['c2b_admin_leads_list', {}],
    ['c2b_admin_lead_detail', { p_lead: leadId }],
    ['c2b_admin_lead_invite', { p_lead: leadId }],
  ]) {
    const r = await rpcAs(clientToken, fn, args);
    expect(r.status, `${fn}: ${r.body}`).toBeGreaterThanOrEqual(400);
  }
  const buyer = await as(browser, 'buyer');
  await buyer.goto('app/admin/leads');
  await expect(buyer.getByRole('heading', { name: 'Leads', exact: true })).toHaveCount(0);
});

test('compliance can see the leads list; ops filter by status works', async ({ browser }) => {
  const comp = await as(browser, 'comp1');
  await comp.goto('app/admin/leads?status=invited');
  await expect(comp.getByTestId('leads-list')).toContainText(`E2E Lead ${state.run} Ltd`);
  await comp.screenshot({ path: `${SHOTS}/test-v4-leads-list.png`, fullPage: true });
  const opsToken = await apiStaffSession(state.users.ops);
  const r = await rpcAs(opsToken, 'c2b_admin_lead_detail', { p_lead: leadId });
  expect(r.status).toBeLessThan(300);
  const detail = JSON.parse(r.body);
  expect(detail.lead.status).toBe('invited');
  expect(detail.history.length).toBe(2);
  expect(detail.notes.length).toBe(1);
});
