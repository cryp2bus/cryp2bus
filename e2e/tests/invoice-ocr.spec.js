import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { api, env, loadState, login } from '../lib.js';

// Invoice OCR on TEST (flag invoice_ocr on): the client attaches a digital PDF invoice in a "Pay a supplier invoice"
// request, presses "Read invoice automatically", reviews the suggestion and applies it to the form.
test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.C2B_E2E_SHOTS || '/workspace/c2b-arch/shots';
let state;
test.beforeAll(() => { state = loadState(); });

function invoicePdf() {
  const lines = ['INVOICE', 'Invoice No: INV-2026-0042', 'Invoice Date: 2026-11-28', 'From: Baltic Parts OU',
    'Total Amount Due: 12,450.00 EUR', 'IBAN: DE89 3704 0044 0532 0130 00', 'BIC: COBADEFFXXX'];
  const esc = (s) => s.replace(/([\\()])/g, '\\$1');
  const content = `BT /F1 12 Tf 50 780 Td 16 TL\n${lines.map((l) => `(${esc(l)}) Tj T*`).join('\n')}\nET\n`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

test('invoice OCR suggests values and the client applies them', async ({ browser }) => {
  const { url, service } = env();
  const flags = await api('GET', `${url}/rest/v1/c2b_feature_flags?select=enabled&key=eq.invoice_ocr`, service);
  test.skip(!flags[0]?.enabled, 'invoice_ocr flag is off');

  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  await login(page, state.users.seller, state);
  await page.goto('app/requests?new=1');
  await page.selectOption('#kind', 'payment');
  const pdf = invoicePdf();
  fs.writeFileSync('/tmp/e2e-invoice.pdf', pdf);
  await page.setInputFiles('input[type=file]', { name: 'invoice-e2e.pdf', mimeType: 'application/pdf', buffer: pdf });
  await expect(page.getByText('invoice-e2e.pdf')).toBeVisible();
  await page.getByTestId('invoice-ocr-read').click();
  const result = page.getByTestId('invoice-ocr-result');
  await expect(result).toBeVisible({ timeout: 60_000 });
  await expect(result).toContainText('12450.00 EUR');
  await expect(result).toContainText('INV-2026-0042');
  await expect(result).toContainText('DE89370400440532013000');
  await page.screenshot({ path: `${SHOTS}/test-v4-invoice-ocr-suggestion.png`, fullPage: true });
  await page.getByTestId('invoice-ocr-apply').click();
  await expect(page.locator('#amount')).toHaveValue('12450.00');
  await expect(page.locator('#fiat')).toHaveValue('EUR');
  await expect(page.locator('#invoice_number')).toHaveValue('INV-2026-0042');
  await expect(page.locator('#invoice_date')).toHaveValue('2026-11-28');
  // seller fixture has an approved IBAN DE89 3704 0044 0532 0130 00 -> pre-selected
  await expect(result).toContainText('Matches your approved beneficiary');
  await expect(page.locator('#beneficiary')).not.toHaveValue('');
  await page.screenshot({ path: `${SHOTS}/test-v4-invoice-ocr-applied.png`, fullPage: true });
  await ctx.close();
});
