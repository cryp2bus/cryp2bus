import { expect, test } from '@playwright/test';
import { api, apiSessionViaAdminLink, apiStaffSession, env, loadState, login, rpcAs, waitCaptcha } from '../lib.js';

// Acceptance story on TEST:
//   registration (captcha) → KYB onboarding (profile + 7 documents) → provider KYB case (signed mock webhook GREEN)
//   → compliance approves → client adds wallets (KYT address screening) → compliance approves wallets
//   → desk request (quote, accept, maker, KYT on execution, checker)
//   → marketplace trade (deposit maker-checker, payment, release maker-checker) → dispute (two-person decision)
//   → role access checks (client / ops / compliance / admin).
test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.C2B_E2E_SHOTS || '';
const pages = {};
let state;
let newcomer; // the freshly registered client
let companyId;

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/test-v2-${name}.png`, fullPage: true });
}

async function as(browser, who) {
  if (pages[who]) return pages[who];
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  await login(page, who === 'newcomer' ? newcomer : state.users[who], state);
  pages[who] = page;
  return page;
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const REQUIRED_DOCS = ['Certificate of incorporation', 'Articles of association', 'Proof of registered address', 'Register of directors', 'UBO and ownership structure', 'Identity documents', 'Source of funds'];

test.beforeAll(() => { state = loadState(); });
test.afterAll(async () => { for (const p of Object.values(pages)) await p.context().close(); });

test('registration with captcha', async ({ page }) => {
  newcomer = { email: `e2e-${state.run}-newcomer@example.test`, password: `E2e-${state.run}-New9x` };
  await page.goto('app/signup');
  await page.fill('#email', newcomer.email);
  await page.fill('#password', newcomer.password);
  await page.fill('#confirm', newcomer.password);
  await page.getByRole('checkbox').click();
  await waitCaptcha(page);
  await shot(page, 'signup-captcha');
  await page.click('button[type=submit]');
  await page.waitForURL(/\/app\/?$/);
  await expect(page.getByText(/company/i).first()).toBeVisible();
});

test('KYB onboarding: profile, documents, submit, provider verdict, compliance approval', async ({ browser }) => {
  const client = await as(browser, 'newcomer');
  await client.goto('app/company');
  const name = `E2E Newcomer ${state.run} GmbH`;
  await client.fill('#legal_name', name);
  await client.fill('#registration_number', `HRB-${state.run}`);
  await client.selectOption('#country', 'Germany');
  await client.selectOption('#business_type', 'Import and export');
  await client.fill('#registered_address', 'Teststrasse 1, 10115 Berlin');
  await client.selectOption('#monthly_volume', { index: 1 });
  await client.fill('#contact_name', 'Test Contact');
  await client.fill('#contact_phone', '+49 30 1234567');
  await client.getByRole('button', { name: 'Create company profile' }).click();
  await expect(client.getByText('Saved')).toBeVisible();

  for (const label of REQUIRED_DOCS) {
    const row = client.locator('li', { hasText: label }).first();
    await row.locator('input[type=file]').setInputFiles({ name: `${label.slice(0, 12).replace(/\W+/g, '-')}.png`, mimeType: 'image/png', buffer: PNG });
    await expect(row.locator('input[type=file]')).toHaveCount(1);
    await expect(row.getByText(/\.png/)).toBeVisible();
  }
  await client.getByRole('button', { name: 'Submit for review' }).click();
  await expect(client.getByText('Under review').first()).toBeVisible();
  await shot(client, 'kyb-submitted-client');

  const { url, service } = env();
  const [c] = await api('GET', `${url}/rest/v1/c2b_companies?legal_name=eq.${encodeURIComponent(name)}&select=id,status`, service);
  companyId = c.id;
  expect(c.status).toBe('submitted');

  // provider case opened automatically (switch kyb_provider_checks on TEST)
  const comp = await as(browser, 'comp1');
  await comp.goto(`app/admin/companies/${companyId}`);
  const kase = comp.getByTestId('kyb-case');
  await expect(kase).toBeVisible();
  await expect(kase).toContainText('Provider review pending');
  await kase.getByTestId('kyb-sim-green').click();
  await expect(kase).toContainText('GREEN');
  await expect(kase).toContainText('Provider review completed');
  await shot(comp, 'kyb-provider-green-backoffice');

  await comp.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(comp.getByText('Approved').first()).toBeVisible();
  await client.goto('app/company');
  await expect(client.getByText('Approved').first()).toBeVisible();
});

test('wallets: KYT address screening, hit cleared by compliance', async ({ browser }) => {
  const client = await as(browser, 'newcomer');
  const add = async (label, address) => {
    await client.goto('app/beneficiaries');
    await client.getByRole('button', { name: 'Add', exact: true }).click();
    await client.selectOption('#kind', 'wallet');
    await client.fill('#label', label);
    await client.selectOption('#network', 'Bitcoin');
    await client.fill('#address', address);
    await client.getByRole('button', { name: 'Send for review' }).click();
    await expect(client.getByText(label).first()).toBeVisible();
  };
  await add(`Clean BTC ${state.run}`, `bc1qclean${state.run}0000000000000000000000`);
  await add(`Risky BTC ${state.run}`, `bc1qrisky${state.run}0000000000000000000000`);
  await client.selectOption('#kind', 'iban').catch(() => {});

  const comp = await as(browser, 'comp1');
  await comp.goto('app/admin/beneficiaries?status=pending');
  const clean = comp.locator('section', { hasText: `Clean BTC ${state.run}` }).last();
  await expect(clean.getByTestId('screening-beneficiary')).toContainText('Clear');
  await clean.getByRole('button', { name: 'Approve', exact: true }).click();

  await comp.goto('app/admin/beneficiaries?status=pending');
  const risky = comp.locator('section', { hasText: `Risky BTC ${state.run}` }).last();
  await expect(risky.getByTestId('screening-beneficiary')).toContainText('Review');
  await risky.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(comp.getByText(/Screening flagged this wallet/).first()).toBeVisible();
  await shot(comp, 'kyt-wallet-hit-blocks-approval');
  await risky.getByLabel('Decision note').fill('Checked source of funds with the client');
  await risky.getByRole('button', { name: 'Clear screening' }).click();
  await expect(risky.getByTestId('screening-beneficiary')).toContainText('cleared');
  await risky.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(risky).toBeHidden();
});

async function addIban(browser) {
  const client = await as(browser, 'newcomer');
  await client.goto('app/beneficiaries');
  await client.getByRole('button', { name: 'Add', exact: true }).click();
  await client.selectOption('#kind', 'iban');
  await client.fill('#label', `EUR account ${state.run}`);
  await client.fill('#iban', 'DE89370400440532013000');
  await client.getByRole('button', { name: 'Send for review' }).click();
  await expect(client.getByText(`EUR account ${state.run}`).first()).toBeVisible();
  const comp = await as(browser, 'comp1');
  await comp.goto('app/admin/beneficiaries?status=pending');
  const row = comp.locator('section', { hasText: `EUR account ${state.run}` }).last();
  await row.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(row).toBeHidden();
}

test('desk request: quote, accept, maker, KYT on execution, checker', async ({ browser }) => {
  await addIban(browser);
  const client = await as(browser, 'newcomer');
  const name = `E2E Newcomer ${state.run} GmbH`;
  await client.goto('app/requests');
  await client.getByRole('button', { name: 'New request' }).click();
  await client.selectOption('#kind', 'sell');
  await client.selectOption('#asset', 'BTC');
  await client.fill('#amount', '0.2');
  await client.selectOption('#beneficiary', { index: 1 });
  await client.getByRole('button', { name: 'Request a quote' }).click();
  await expect(client.getByText(/Sell crypto/).first()).toBeVisible();

  const ops = await as(browser, 'ops');
  await ops.goto('app/admin/requests?status=pending');
  const card = ops.locator('section', { hasText: name }).first();
  await card.locator('input[id^="rate-"]').fill('82000');
  await card.getByRole('button', { name: 'Send quote to client' }).click();
  await expect(card).toBeHidden();

  await client.goto('app/requests');
  await client.getByRole('button', { name: 'Accept quote' }).first().click();
  await expect(client.getByRole('button', { name: 'Accept quote' })).toHaveCount(0);

  await ops.goto('app/admin/requests?status=accepted');
  const acc = ops.locator('section', { hasText: name }).first();
  await acc.getByRole('button', { name: 'I executed the transfer' }).click();
  await acc.locator('input[id^="tx-"]').fill(`e2e-desk-sanction-${state.run}`);
  await acc.getByRole('button', { name: 'Record execution' }).click();
  await expect(acc).toBeHidden();

  const comp = await as(browser, 'comp1');
  await comp.goto('app/admin/requests?status=awaiting_confirmation');
  const chk = comp.locator('section', { hasText: name }).first();
  const href = await chk.getByRole('link').first().getAttribute('href');
  await comp.goto(href.replace(/^\/cryp2bus-test\//, '').replace(/^\//, ''));
  const panel = comp.getByTestId('screening-request');
  await expect(panel).toContainText('Blocked');
  await shot(comp, 'kyt-desk-blocked');
  await panel.getByLabel('Decision note').fill('False positive: exchange hot wallet, checked');
  await panel.getByRole('button', { name: 'Clear screening' }).click();
  await expect(panel).toContainText('cleared');

  await comp.goto('app/admin/requests?status=awaiting_confirmation');
  const chk2 = comp.locator('section', { hasText: name }).first();
  await chk2.getByRole('button', { name: 'Confirm executed' }).click();
  await expect(chk2).toBeHidden();
  await client.goto('app/requests');
  await expect(client.getByText('Executed').first()).toBeVisible();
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
  await seller.getByRole('button', { name: 'Publish order' }).click();
  await expect(seller.getByText(note)).toBeVisible();

  const buyer = await as(browser, 'buyer');
  await buyer.goto('app/market');
  const order = buyer.locator('[data-testid=order]', { hasText: note }).locator('..');
  await order.getByRole('button', { name: 'Buy' }).click();
  await order.locator('select[id^="w-"]').selectOption({ index: 1 });
  await order.getByRole('button', { name: 'Send offer' }).click();
  await expect(order.getByRole('button', { name: 'Send offer' })).toHaveCount(0);

  await seller.goto('app/market/mine');
  const mine = seller.locator('[data-testid=my-order]', { hasText: `${amount} BTC` }).first();
  await expect(mine.getByTestId('received-offer').first()).toBeVisible();
  await mine.getByRole('button', { name: 'Accept & start trade' }).click();
  await seller.waitForURL(/\/app\/trades\/[0-9a-f-]{36}/);
  return seller.url().split('/trades/')[1];
}

test('marketplace settlement with maker-checker and KYT on the release', async ({ browser }) => {
  const tradeId = await createOrderAndTrade(browser, '0.04', `E2E v2 lot ${state.run} C`);
  const seller = pages.seller;
  const ops = await as(browser, 'ops');
  await ops.goto(`app/admin/market/trades/${tradeId}`);
  await ops.fill('#mv-tx', `e2e-dep-${state.run}`);
  await ops.getByRole('button', { name: 'Record movement' }).click();
  await expect(ops.getByTestId('movement')).toContainText('Waiting for checker');

  const comp = await as(browser, 'comp1');
  await comp.goto(`app/admin/market/trades/${tradeId}`);
  await expect(comp.getByTestId('screening-movement').first()).toContainText('Clear');
  await comp.getByRole('button', { name: 'Confirm (checker)' }).click();
  await expect(comp.getByText('Deposit confirmed · buyer pays').first()).toBeVisible();

  const buyer = pages.buyer;
  await buyer.goto(`app/trades/${tradeId}`);
  await buyer.fill('#pay-ref', `SEPA-V2-${state.run}`);
  await buyer.getByRole('button', { name: 'I have paid' }).click();
  await expect(buyer.getByText('Payment reported').first()).toBeVisible();

  await seller.goto(`app/trades/${tradeId}`);
  await seller.getByRole('button', { name: 'I received the money' }).click();
  await expect(seller.getByText('Payment confirmed · release pending').first()).toBeVisible();

  await ops.goto(`app/admin/market/trades/${tradeId}`);
  await expect(ops.locator('#mv-purpose')).toHaveValue('release');
  await ops.fill('#mv-tx', `e2e-rel-mixer-${state.run}`);
  await ops.getByRole('button', { name: 'Record movement' }).click();
  await expect(ops.getByText('Release recorded · 2nd check').first()).toBeVisible();

  await comp.goto(`app/admin/market/trades/${tradeId}`);
  const release = comp.locator('[data-testid=movement]', { hasText: `e2e-rel-mixer-${state.run}` });
  await expect(release.getByTestId('screening-movement')).toContainText('Review');
  await release.getByRole('button', { name: 'Confirm (checker)' }).click();
  await expect(comp.getByText(/Screening flagged this movement/).first()).toBeVisible();
  await shot(comp, 'kyt-release-hit-blocks-checker');
  await release.getByLabel('Decision note').fill('Mixer exposure reviewed, funds legitimate');
  await release.getByRole('button', { name: 'Clear screening' }).click();
  await expect(release.getByTestId('screening-movement')).toContainText('cleared');
  await comp.goto(`app/admin/market/trades/${tradeId}`);
  await comp.locator('[data-testid=movement]', { hasText: `e2e-rel-mixer-${state.run}` }).getByRole('button', { name: 'Confirm (checker)' }).click();
  await expect(comp.getByText('Completed').first()).toBeVisible();
});

test('marketplace dispute: evidence, two-person decision', async ({ browser }) => {
  const tradeId = await createOrderAndTrade(browser, '0.02', `E2E v2 lot ${state.run} D`);
  const buyer = pages.buyer;
  await buyer.goto(`app/trades/${tradeId}`);
  await buyer.getByRole('button', { name: 'Open a dispute' }).click();
  await buyer.fill('#dispute-reason', 'Seller asked for payment before the deposit');
  await buyer.getByRole('button', { name: 'Open dispute' }).click();
  await expect(buyer.getByTestId('case')).toContainText('Case open');
  await buyer.fill('#evidence-note', 'Screenshot of the request for early payment');
  await buyer.setInputFiles('#evidence-file', { name: 'evidence.png', mimeType: 'image/png', buffer: PNG });
  await buyer.getByRole('button', { name: 'Add evidence' }).click();
  await expect(buyer.getByTestId('case')).toContainText('evidence.png');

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
  await expect(ops.getByText(/compliance/i).first()).toBeVisible();

  const comp1 = await as(browser, 'comp1');
  await comp1.goto(`app/admin/market/trades/${tradeId}`);
  await comp1.selectOption('#case-outcome', 'cancel_unfunded');
  await comp1.fill('#case-note', 'No deposit was made; the trade is cancelled.');
  await comp1.getByRole('button', { name: 'Propose decision' }).click();
  await expect(comp1.getByText('Another compliance or admin person must decide')).toBeVisible();

  const comp2 = await as(browser, 'comp2');
  await comp2.goto(`app/admin/market/trades/${tradeId}`);
  await comp2.getByRole('button', { name: 'Approve decision' }).click();
  await expect(comp2.getByText('Decided').first()).toBeVisible();
  await buyer.goto(`app/trades/${tradeId}`);
  await expect(buyer.getByText('Cancelled').first()).toBeVisible();
});

test('role access: client cannot open the back office; ops cannot decide KYB or screenings; admin can', async ({ browser }) => {
  const client = await as(browser, 'newcomer');
  await client.goto('app/admin/compliance');
  await expect(client.getByRole('heading', { name: 'Compliance checks' })).toHaveCount(0);
  await shot(client, 'role-client-no-backoffice');

  const comp = await as(browser, 'comp1');
  await comp.goto('app/admin/compliance');
  await expect(comp.getByRole('heading', { name: 'Compliance checks' })).toBeVisible();
  await expect(comp.getByTestId('kyb-cases')).toContainText(`E2E Newcomer ${state.run} GmbH`);
  await shot(comp, 'compliance-queue');

  // server-side role checks with aal2 API tokens (staff functions require the second factor,
  // so an aal1 token would be refused for every role and prove nothing)
  const { url, anon } = env();
  const opsToken = await apiStaffSession(state.users.ops);
  const opsWallets = await api('GET', `${url}/rest/v1/c2b_beneficiaries?select=id&kind=eq.wallet&company_id=eq.${companyId}`, anon, undefined, opsToken);
  expect(opsWallets.length).toBeGreaterThan(0);
  const walletId = opsWallets[0].id;
  for (const [fn, args] of [
    ['c2b_admin_kyb_open_case', { p_company: companyId }],
    ['c2b_admin_rescreen', { p_subject_type: 'beneficiary', p_subject_id: walletId }],
  ]) {
    const r = await rpcAs(opsToken, fn, args);
    expect(r.status, `${fn}: ${r.body}`).toBeGreaterThanOrEqual(400);
    expect(r.body).toContain('Staff role');
  }

  // admin: sees the compliance queue and may run provider actions (re-screen adds a screening row, mock provider)
  const admin = await as(browser, 'admin');
  await admin.goto('app/admin/compliance');
  await expect(admin.getByRole('heading', { name: 'Compliance checks' })).toBeVisible();
  await expect(admin.getByTestId('kyb-cases')).toContainText(`E2E Newcomer ${state.run} GmbH`);
  await shot(admin, 'role-admin-compliance-queue');
  const adminToken = await apiStaffSession(state.users.admin);
  const bens = await api('GET', `${url}/rest/v1/c2b_beneficiaries?select=id&kind=eq.wallet&company_id=eq.${companyId}`, anon, undefined, adminToken);
  const adminScreen = await rpcAs(adminToken, 'c2b_admin_rescreen', { p_subject_type: 'beneficiary', p_subject_id: bens[0].id });
  expect(adminScreen.status, adminScreen.body).toBeLessThan(300);
  const rolesRes = await api('GET', `${url}/rest/v1/c2b_staff_roles?select=role&user_id=eq.${state.users.admin.id}`, anon, undefined, adminToken);
  expect(rolesRes.map((r) => r.role)).toEqual(['admin']);

  // a client cannot read provider cases or screenings
  const cliToken = await apiSessionViaAdminLink(newcomer.email);
  for (const t of ['c2b_kyb_cases', 'c2b_screenings']) {
    const rows = await api('GET', `${url}/rest/v1/${t}?select=id`, anon, undefined, cliToken);
    expect(rows).toEqual([]);
  }
});

test('public lead form: captcha required', async ({ request }) => {
  const { url, anon } = env();
  const noToken = await request.post(`${url}/functions/v1/cryp2bus-lead`, {
    headers: { Origin: 'https://cryp2bus.github.io', 'Content-Type': 'text/plain;charset=utf-8' },
    data: JSON.stringify({ email: `e2e-${state.run}-lead@example.test`, company: 'E2E lead' }),
  });
  expect(noToken.status()).toBe(400);
  expect(await noToken.json()).toMatchObject({ error: 'captcha' });
  // Real Turnstile secret on TEST: Cloudflare's dummy token and any bogus token must be rejected.
  for (const tok of ['XXXX.DUMMY.TOKEN.XXXX', 'bogus-token-123']) {
    const bad = await request.post(`${url}/functions/v1/cryp2bus-lead`, {
      headers: { Origin: 'https://cryp2bus.github.io', 'Content-Type': 'text/plain;charset=utf-8' },
      data: JSON.stringify({ email: `e2e-${state.run}-lead@example.test`, company: 'E2E lead', captcha_token: tok }),
    });
    expect(bad.status(), tok).toBe(400);
    expect(await bad.json()).toMatchObject({ error: 'captcha' });
  }
  // Supabase Auth: password grant with a bogus captcha token is refused before credentials are checked.
  const auth = await request.post(`${url}/auth/v1/token?grant_type=password`, {
    headers: { apikey: anon, 'Content-Type': 'application/json' },
    data: { email: newcomer.email, password: newcomer.password, gotrue_meta_security: { captcha_token: 'bogus-token-123' } },
  });
  expect(auth.status()).toBe(400);
  expect(await auth.json()).toMatchObject({ error_code: 'captcha_failed' });
});
