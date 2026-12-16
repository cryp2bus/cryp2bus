// QA 15 Dec 2026: invoice reader amounts, compressed PDFs, ambiguous totals.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseInvoiceText, pdfTextLayer } from '../supabase/functions/_shared/invoice_ocr.ts';

const amountOf = (line) => parseInvoiceText(`Invoice No: A-1\n${line}`).amount;

test('ungrouped amounts of 1000 and more are read whole', () => {
  const cases = [['Total: EUR 999.99', '999.99'], ['Total: EUR 1000.00', '1000.00'], ['Total: EUR 1234.56', '1234.56'], ['Total: 1234,56 EUR', '1234.56'],
    ['Total: EUR 1234', '1234'], ['Total: USD 4378.12', '4378.12'], ['Total: EUR 12345678,98', '12345678.98'], ['Total: EUR 1.234,56', '1234.56']];
  for (const [line, want] of cases) assert.equal(amountOf(line), want, line);
});

test('two different totals are not chosen silently', () => {
  const x = parseInvoiceText('Invoice No: A-1\nTotal: EUR 10.00\nAlternative total: USD 11.85\nPlease choose one currency before payment.');
  assert.equal(x.amount, null);
  assert.match((x.warnings || []).join(' '), /more than one total/);
  const same = parseInvoiceText('Invoice No: A-1\nTotal: 124.00 EUR\nTotal due: EUR 124,00');
  assert.equal(same.amount, '124.00');
});

test('PDF with ASCII85 + Flate content has a text layer', async () => {
  const plain = await pdfTextLayer(new Uint8Array(readFileSync(new URL('./fixtures/inv_comp0.pdf', import.meta.url))));
  const packed = await pdfTextLayer(new Uint8Array(readFileSync(new URL('./fixtures/inv_comp1.pdf', import.meta.url))));
  assert.ok(packed && packed.length > 0, 'compressed PDF text');
  assert.equal(packed, plain);
  assert.equal(parseInvoiceText(packed).amount, '124.00');
});
