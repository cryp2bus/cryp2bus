import { expect, test } from '@playwright/test';
import { api, apiStaffSession, env, loadState, login, rpcAs, waitCaptcha } from '../lib.js';

// One serial story on the TEST site: sign-up/login, desk request lifecycle, marketplace trade lifecycle, dispute.
test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.C2B_E2E_SHOTS || '';
const pages = {};
let state;

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/test-mp-${name}.png`, fullPage: true });
}

async function as(browser, who) {
  if (pages[who]) return pages[who];
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  await login(page, state.users[who], state);
  pages[who] = page;
  return page;
}

test.beforeAll(() => { state = loadState(); });
test.afterAll(async () => { for (const p of Object.values(pages)) await p.context().close(); });

test('sign up, sign out, sign in', async ({ page }) => {
  const u = state.users.signup;
  await page.goto('app/signup');
  await page.fill('#email', u.email);
  await page.fill('#password', u.password);
  await page.fill('#confirm', u.password);
  await page.getByRole('checkbox').click();
  await waitCaptcha(page);
  await page.click('button[type=submit]');
  await page.waitForURL(/\/app\/?$/);
  await expect(page.getByText(/company/i).first()).toBeVisible();
  await page.getByRole('button', { name: /sign out/i }).first().click();
  await page.waitForURL(/\/app\/login/);
  await login(page, u);
  await expect(page).toHaveURL(/\/app\/?$/);
});

test('desk request: quote, accept, execute (maker), confirm (checker)', async ({ browser }) => {
  const client = await as(browser, 'seller');
  await client.goto('app/requests');
  await client.getByRole('button', { name: 'New request' }).click();
  await client.selectOption('#kind', 'buy');
  await client.selectOption('#asset', 'BTC');
  await client.fill('#amount', '10000');
  await client.selectOption('#beneficiary', { index: 1 });
  await client.getByRole('button', { name: 'Request a quote' }).click();
  await expect(client.getByText(/Buy crypto/).first()).toBeVisible();

  const ops = await as(browser, 'ops');
  await ops.goto('app/admin/requests?status=pending');
  const card = ops.locator('section', { hasText: state.companies && `E2E Seller ${state.run} GmbH` }).first();
  await card.locator('input[id^="rate-"]').fill('82000');
  await card.getByRole('button', { name: 'Send quote to client' }).click();
  await expect(card).toBeHidden();

  await client.goto('app/requests');
  await client.getByRole('button', { name: 'Accept quote' }).first().click();
  await expect(client.getByRole('button', { name: 'Accept quote' })).toHaveCount(0);

  await ops.goto('app/admin/requests?status=accepted');
  const acc = ops.locator('section', { hasText: `E2E Seller ${state.run} GmbH` }).first();
  await acc.getByRole('button', { name: 'I executed the transfer' }).click();
  await acc.locator('input[id^="tx-"]').fill(`e2e-desk-${state.run}`);
  await acc.getByRole('button', { name: 'Record execution' }).click();
  await expect(acc).toBeHidden();

  const comp = await as(browser, 'comp1');
  await comp.goto('app/admin/requests?status=awaiting_confirmation');
  const chk = comp.locator('section', { hasText: `E2E Seller ${state.run} GmbH` }).first();
  await chk.getByRole('button', { name: 'Confirm executed' }).click();
  await expect(chk).toBeHidden();
  await comp.goto('app/admin/requests?status=executed');
  await expect(comp.getByText(`E2E Seller ${state.run} GmbH`).first()).toBeVisible();
});

async function createOrderAndTrade(browser, amount, note) {
  const seller = await as(browser, 'seller');
  await seller.goto('app/market');
  await seller.getByRole('button', { name: 'Sell crypto' }).click();
  await seller.selectOption('#o-asset', 'BTC');
  await seller.selectOption('#o-network', 'Bitcoin');
  await seller.fill('#o-amount', amount);
  await seller.fill('#o-rate', '82000');
  await seller.selectOption('#o-account', { index: 1 });
  await seller.fill('#o-note', note);
  await shot(seller, 'create-order');
  await seller.getByRole('button', { name: 'Publish order' }).click();
  await expect(seller.getByText(note)).toBeVisible();

  const buyer = await as(browser, 'buyer');
  await buyer.goto('app/market');
  const order = buyer.locator('[data-testid=order]', { hasText: note }).locator('..');
  await order.getByRole('button', { name: 'Buy' }).click();
  await order.locator('select[id^="w-"]').selectOption({ index: 1 });
  await shot(buyer, 'board-offer');
  await order.getByRole('button', { name: 'Send offer' }).click();
  await expect(order.getByRole('button', { name: 'Send offer' })).toHaveCount(0);

  await seller.goto('app/market/mine');
  const mine = seller.locator('[data-testid=my-order]', { hasText: `${amount} BTC` }).first();
  await expect(mine.getByTestId('received-offer').first()).toBeVisible();
  await shot(seller, 'my-orders');
  await mine.getByRole('button', { name: 'Accept & start trade' }).click();
  await seller.waitForURL(/\/app\/trades\/[0-9a-f-]{36}/);
  return seller.url().split('/trades/')[1];
}

test('marketplace trade: order, offer, deposit (maker-checker), payment, release (maker-checker)', async ({ browser }) => {
  const tradeId = await createOrderAndTrade(browser, '0.05', `E2E lot ${state.run} A`);
  const seller = pages.seller;
  await expect(seller.getByTestId('instructions')).toContainText('Send exactly');
  await seller.fill('#trade-message', 'Deposit is on its way');
  await seller.getByRole('button', { name: 'Send' }).click();
  await expect(seller.getByTestId('trade-chat')).toContainText('Deposit is on its way');
  await shot(seller, 'trade-room-seller');

  const ops = await as(browser, 'ops');
  await ops.goto(`app/admin/market/trades/${tradeId}`);
  await ops.fill('#mv-tx', `e2e-dep-${state.run}`);
  await ops.getByRole('button', { name: 'Record movement' }).click();
  await expect(ops.getByTestId('movement')).toContainText('Waiting for checker');
  await expect(ops.getByText('You recorded this movement')).toBeVisible();

  const comp = await as(browser, 'comp1');
  await comp.goto('app/admin/market');
  await expect(comp.getByTestId('movement').first()).toBeVisible();
  await expect(comp.getByTestId('queue-trade').first()).toBeVisible();
  await shot(comp, 'staff-queue');
  await comp.goto(`app/admin/market/trades/${tradeId}`);
  await comp.getByRole('button', { name: 'Confirm (checker)' }).click();
  await expect(comp.getByText('Deposit confirmed · buyer pays').first()).toBeVisible();

  const buyer = pages.buyer;
  await buyer.goto(`app/trades/${tradeId}`);
  await buyer.fill('#pay-ref', `SEPA-E2E-${state.run}`);
  await shot(buyer, 'trade-room-buyer');
  await buyer.getByRole('button', { name: 'I have paid' }).click();
  await expect(buyer.getByText('Payment reported').first()).toBeVisible();

  await seller.goto(`app/trades/${tradeId}`);
  await seller.getByRole('button', { name: 'I received the money' }).click();
  await expect(seller.getByText('Payment confirmed · release pending').first()).toBeVisible();

  await ops.goto(`app/admin/market/trades/${tradeId}`);
  await expect(ops.locator('#mv-purpose')).toHaveValue('release');
  await ops.fill('#mv-tx', `e2e-rel-${state.run}`);
  await ops.getByRole('button', { name: 'Record movement' }).click();
  await expect(ops.getByText('Release recorded · 2nd check').first()).toBeVisible();

  await comp.goto(`app/admin/market/trades/${tradeId}`);
  await comp.getByRole('button', { name: 'Confirm (checker)' }).click();
  await expect(comp.getByText('Completed').first()).toBeVisible();
  await buyer.goto(`app/trades/${tradeId}`);
  await expect(buyer.getByText('Completed').first()).toBeVisible();
  await shot(buyer, 'trade-completed');
});

test('marketplace dispute: evidence, two-person decision', async ({ browser }) => {
  const tradeId = await createOrderAndTrade(browser, '0.03', `E2E lot ${state.run} B`);
  const buyer = pages.buyer;
  await buyer.goto(`app/trades/${tradeId}`);
  await buyer.getByRole('button', { name: 'Open a dispute' }).click();
  await buyer.fill('#dispute-reason', 'Seller asked for payment before the deposit');
  await buyer.getByRole('button', { name: 'Open dispute' }).click();
  await expect(buyer.getByTestId('case')).toContainText('Case open');
  await buyer.fill('#evidence-note', 'Screenshot of the request for early payment');
  await buyer.setInputFiles('#evidence-file', { name: 'evidence.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
  await buyer.getByRole('button', { name: 'Add evidence' }).click();
  await expect(buyer.getByTestId('case')).toContainText('evidence.png');
  await shot(buyer, 'dispute-client');

  const ops = await as(browser, 'ops');
  await ops.goto(`app/admin/market/trades/${tradeId}`);
  // Role-based UI (#29): ops does not get the dispute decision form; the server refuses ops as well.
  await expect(ops.getByText('Dispute decisions need the compliance or admin role.').first()).toBeVisible();
  await expect(ops.getByRole('button', { name: 'Propose decision' })).toHaveCount(0);
  const { service: serviceKey } = env();
  const cases = await api('GET', `${env().url}/rest/v1/mp_cases?trade_id=eq.${tradeId}&select=id`, serviceKey, undefined, serviceKey);
  const opsToken = await apiStaffSession(state.users.ops);
  const opsTry = await rpcAs(opsToken, 'mp_admin_propose_case_resolution', { p_case: cases[0].id, p_outcome: 'cancel_unfunded', p_note: 'Ops should not be able to decide' });
  expect(opsTry.status).toBeGreaterThanOrEqual(400);
  await expect(ops.getByText(/needs the compliance or admin role|compliance/i).first()).toBeVisible();

  const comp1 = await as(browser, 'comp1');
  await comp1.goto(`app/admin/market/trades/${tradeId}`);
  await comp1.selectOption('#case-outcome', 'cancel_unfunded');
  await comp1.fill('#case-note', 'No deposit was made; the trade is cancelled.');
  await comp1.getByRole('button', { name: 'Propose decision' }).click();
  await expect(comp1.getByText('Another compliance or admin person must decide')).toBeVisible();
  await shot(comp1, 'dispute-proposed');

  const comp2 = await as(browser, 'comp2');
  await comp2.goto(`app/admin/market/trades/${tradeId}`);
  await comp2.getByRole('button', { name: 'Approve decision' }).click();
  await expect(comp2.getByText('Decided').first()).toBeVisible();
  await buyer.goto(`app/trades/${tradeId}`);
  await expect(buyer.getByText('Cancelled').first()).toBeVisible();
  await expect(buyer.getByText(/Decision: Cancel/)).toBeVisible();
  await shot(buyer, 'dispute-decided');
});
