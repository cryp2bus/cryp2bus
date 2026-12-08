import { expect, test } from '@playwright/test';
import { loadState, login } from '../lib.js';

// QA of the 4 Dec features through the UI: lead status rules in the form, reject needs a reason, reopen;
// invoice OCR with a photo (mock asks for a provider) and a wrong file type; OCR hint text.
test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.C2B_E2E_SHOTS || '/workspace/c2b-arch/shots';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let state;
const pages = {};
test.beforeAll(() => { state = loadState(); });
test.afterAll(async () => { for (const p of Object.values(pages)) await p.context().close(); });

async function as(browser, who) {
  if (pages[who]) return pages[who];
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  await login(page, state.users[who], state);
  pages[who] = page;
  return page;
}

const options = async (page) => (await page.locator('#lead-next option').allTextContents()).filter((t) => t !== 'Select…');

test('lead form offers only allowed transitions; reject needs a reason; rejected lead can be reopened', async ({ browser }) => {
  const ops = await as(browser, 'ops');
  await ops.goto('app/admin/leads');
  await ops.getByTestId('leads-add').click();
  const company = `QA Lead ${state.run} SRL`;
  await ops.fill('#nl-company', company);
  await ops.fill('#nl-email', `e2e-${state.run}-qalead@example.test`);
  await ops.getByRole('button', { name: 'Save lead' }).click();
  const detail = ops.getByTestId('lead-detail');
  await expect(detail.getByText(company)).toBeVisible();

  expect(await options(ops)).toEqual(['Contacted', 'Invited', 'Rejected']);
  await ops.selectOption('#lead-next', 'rejected');
  const update = detail.getByRole('button', { name: 'Update status' });
  await expect(update).toBeDisabled();
  await ops.fill('#lead-status-note', 'No');
  await expect(update).toBeDisabled();
  await ops.fill('#lead-status-note', 'Outside our target market');
  await update.click();
  await expect(ops.getByTestId('lead-history')).toContainText('Outside our target market');
  expect(await options(ops)).toEqual(['New']);
  await ops.selectOption('#lead-next', 'new');
  await ops.fill('#lead-status-note', 'Reopened after a call');
  await update.click();
  await expect(ops.getByTestId('lead-history')).toContainText('Reopened after a call');
  await ops.screenshot({ path: `${SHOTS}/test-v5-qa-lead-reopened.png`, fullPage: true });
});

test('invoice OCR: photo gets a clear note, wrong file type refused, hint mentions automatic reading', async ({ browser }) => {
  const client = await as(browser, 'seller');
  await client.goto('app/requests?new=1');
  await client.selectOption('#kind', 'payment');
  await client.setInputFiles('input[type=file]', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(client.getByText('Upload a PDF, PNG or JPG file.')).toBeVisible();
  await client.setInputFiles('input[type=file]', { name: 'invoice-photo.png', mimeType: 'image/png', buffer: PNG });
  await expect(client.getByText('invoice-photo.png')).toBeVisible();
  await expect(client.getByTestId('invoice-hint')).toContainText('suggest the values');
  await client.getByTestId('invoice-ocr-read').click();
  await expect(client.getByTestId('invoice-ocr-result')).toContainText('Photos need an OCR provider');
  await expect(client.getByTestId('invoice-ocr-apply')).toHaveCount(0);
  await client.screenshot({ path: `${SHOTS}/test-v5-qa-ocr-photo.png`, fullPage: true });
});
