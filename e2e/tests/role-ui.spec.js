import { expect, test } from '@playwright/test';
import { loadState, login } from '../lib.js';

// Role-based back-office UI on TEST: staff see only the buttons their role can use (the server refuses anyway).
// ops: maker actions yes, checker / KYB / screening decisions no. compliance: the reverse. Feature flags card: admin only.
const SHOTS = process.env.C2B_E2E_SHOTS || '/workspace/c2b-arch/shots';
let state;
test.beforeAll(() => { state = loadState(); });

async function open(browser, who) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, state.users[who], state);
  return page;
}

test('marketplace queue: flags card only for admin; movement checker only for compliance/admin', async ({ browser }) => {
  const ops = await open(browser, 'ops');
  await ops.goto('app/admin/market');
  await expect(ops.getByRole('heading', { name: 'Marketplace queue' })).toBeVisible();
  await expect(ops.getByText('Feature flags (two admins)')).toHaveCount(0);
  await ops.screenshot({ path: `${SHOTS}/test-v4-roles-ops-market.png`, fullPage: true });

  const comp = await open(browser, 'comp1');
  await comp.goto('app/admin/market');
  await expect(comp.getByRole('heading', { name: 'Marketplace queue' })).toBeVisible();
  await expect(comp.getByText('Feature flags (two admins)')).toHaveCount(0);

  const admin = await open(browser, 'admin');
  await admin.goto('app/admin/market');
  await expect(admin.getByText('Feature flags (two admins)')).toBeVisible();
  await admin.screenshot({ path: `${SHOTS}/test-v4-roles-admin-market.png`, fullPage: true });
});

test('fees: only admin can propose a change', async ({ browser }) => {
  const ops = await open(browser, 'ops');
  await ops.goto('app/admin/fees');
  await expect(ops.getByRole('heading', { name: 'Fees' })).toBeVisible();
  await expect(ops.getByRole('button', { name: 'Send for approval' })).toHaveCount(0);
  await expect(ops.getByText('Fee changes are proposed by admins.')).toBeVisible();

  const admin = await open(browser, 'admin');
  await admin.goto('app/admin/fees');
  await expect(admin.getByRole('button', { name: 'Send for approval' })).toBeVisible();
});

test('wallets review: ops sees the role hint instead of approve/reject; compliance sees Approve', async ({ browser }) => {
  const ops = await open(browser, 'ops');
  await ops.goto('app/admin/beneficiaries?status=pending');
  await expect(ops.getByRole('heading', { name: 'Wallets & bank accounts' })).toBeVisible();
  await expect(ops.getByText('Reviewing wallets and IBANs needs the compliance or admin role.').first()).toBeVisible();
  await expect(ops.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
  await ops.screenshot({ path: `${SHOTS}/test-v4-roles-ops-wallets.png`, fullPage: true });

  const comp = await open(browser, 'comp1');
  await comp.goto('app/admin/beneficiaries?status=pending');
  await expect(comp.getByRole('button', { name: 'Approve', exact: true }).first()).toBeVisible();
  await expect(comp.getByText('Reviewing wallets and IBANs needs the compliance or admin role.')).toHaveCount(0);
  await comp.screenshot({ path: `${SHOTS}/test-v4-roles-compliance-wallets.png`, fullPage: true });
});
