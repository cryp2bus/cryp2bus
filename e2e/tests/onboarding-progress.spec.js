import { expect, test } from '@playwright/test';
import { api, env, loadState, login } from '../lib.js';

// Cabinet overview → onboarding progress: a brand-new client sees what is left; an approved client with an
// approved account sees review and account steps done and the next step offered.
const SHOTS = process.env.C2B_E2E_SHOTS || '/workspace/c2b-arch/shots';
let state;
test.beforeAll(() => { state = loadState(); });

test('new client: progress shows the remaining steps and the next one', async ({ browser }) => {
  const { url, service } = env();
  const user = { email: `e2e-${state.run}-onboard@example.test`, password: state.users.seller.password };
  await api('POST', `${url}/auth/v1/admin/users`, service, { email: user.email, password: user.password, email_confirm: true });
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, user, state);
  const progress = page.getByTestId('onboarding-progress');
  await expect(progress).toBeVisible();
  await expect(page.getByText(/Onboarding progress · 0 of 6 done/)).toBeVisible();
  for (const id of ['account', 'profile', 'documents', 'review', 'beneficiary', 'request']) {
    await expect(page.getByTestId(`onboarding-${id}`)).toHaveAttribute('data-done', 'no');
  }
  await expect(page.getByTestId('onboarding-request')).toContainText('Available after approval.');
  await expect(page.getByRole('link', { name: /Next: Account and second factor/ })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/test-v5-onboarding-new-client.png`, fullPage: false });
  await ctx.close();
});

test('approved client: review and account steps done, first request offered', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, state.users.buyer, state);
  await expect(page.getByTestId('onboarding-progress')).toBeVisible();
  await expect(page.getByTestId('onboarding-review')).toHaveAttribute('data-done', 'yes');
  await expect(page.getByTestId('onboarding-beneficiary')).toHaveAttribute('data-done', 'yes');
  await expect(page.getByTestId('onboarding-profile')).toHaveAttribute('data-done', 'yes');
  await expect(page.getByTestId('onboarding-documents')).toHaveAttribute('data-done', 'yes');
  await expect(page.getByTestId('onboarding-request')).toContainText(/Ask for a quote|Done/);
  await page.screenshot({ path: `${SHOTS}/test-v5-onboarding-approved-client.png`, fullPage: false });
  await ctx.close();
});
