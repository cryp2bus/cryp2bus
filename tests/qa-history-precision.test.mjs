// QA wave 2, package 4: exact prices and amounts (V53, V54), zero fee (V55), payout account in History (V59),
// local period in the client CSV (V81).
import test from 'node:test';
import assert from 'node:assert/strict';
import { crypto8, cryptoExact, csvRow, feeText, priceFmt } from '../src/lib/c2b/config.js';
import { accountTail, exactSelect, exactValue, formatDecimalExact, historyPeriodColumns } from '../src/lib/c2b/exact.js';

test('V53: a small positive price is not shown as zero and keeps up to 10 decimals', () => {
  assert.equal(priceFmt('0.0000000037'), '0.0000000037');
  assert.equal(priceFmt(0.0000000037), '0.0000000037');
  assert.equal(priceFmt('0.000012431'), '0.000012431');
  assert.equal(priceFmt('1.01483075'), '1.01483075');
  assert.equal(priceFmt('1.5'), '1.50');
  assert.equal(priceFmt(0), '0.00');
  assert.equal(priceFmt(null), '—');
  // 1 EUR without fee at 0.000012431 EUR per USDT buys 80,444.05116242 USDT
  assert.ok(Math.abs(1 / 0.000012431 - 80444.05116242) < 1e-6);
});

test('V53: a shortened price is marked as rounded', () => {
  assert.equal(priceFmt('0.123456789012'), '≈0.123456789');
});

test('V54: large crypto amounts keep all eight decimals from the text value', () => {
  assert.equal(crypto8('270270270.27027027', 'USDT'), '270,270,270.27027027 USDT');
  assert.equal(crypto8('5405405.40540541', 'USDT'), '5,405,405.40540541 USDT');
  // The double loses the last digits, which is why the query asks for text.
  assert.notEqual(crypto8(270270270.27027027, 'USDT'), '270,270,270.27027027 USDT');
  const row = { quote_asset_amount: 270270270.27027027, quote_asset_amount_exact: '270270270.27027027' };
  assert.equal(cryptoExact(row, 'quote_asset_amount', 'USDT'), '270,270,270.27027027 USDT');
  assert.equal(cryptoExact({ quote_asset_amount: 12.5 }, 'quote_asset_amount', 'BTC'), '12.5 BTC');
  assert.equal(crypto8(null, 'BTC'), '—');
  assert.equal(formatDecimalExact('1000.00000000').text, '1,000');
});

test('V54: the select list asks PostgREST for text copies of numeric columns', () => {
  const sel = exactSelect('*');
  assert.ok(sel.startsWith('*, '));
  assert.ok(sel.includes('quote_asset_amount_exact:quote_asset_amount::text'));
  assert.ok(sel.includes('quote_price_exact:quote_price::text'));
  assert.equal(exactValue({ amount: 1, amount_exact: '1.00000001' }, 'amount'), '1.00000001');
  assert.equal(exactValue({ amount: 1, amount_exact: null }, 'amount'), 1);
});

test('V55: a zero fee is 0.00, a missing fee is a dash', () => {
  assert.equal(feeText({ quote_fee_amount: 0 }, 'EUR'), '0.00 EUR');
  assert.equal(feeText({ quote_fee_amount: '0.00' }, 'EUR'), '0.00 EUR');
  assert.equal(feeText({ quote_fee_amount: 0.01 }, 'EUR'), '0.01 EUR');
  assert.equal(feeText({ quote_fee_amount: null }, 'EUR'), '—');
  assert.equal(feeText({}, 'EUR'), '—');
  const zero = csvRow({ ref: 'R', kind: 'buy', status: 'executed', quote_fee_amount: 0, quote_fee_amount_exact: '0.00' });
  const missing = csvRow({ ref: 'R', kind: 'buy', status: 'pending', quote_fee_amount: null, quote_fee_amount_exact: null });
  assert.equal(zero[14], '0.00');
  assert.equal(missing[14], '');
});

test('V54: CSV exports the exact decimal text', () => {
  const row = csvRow({ ref: 'R', kind: 'buy', status: 'executed', quote_asset_amount: 270270270.27027027, quote_asset_amount_exact: '270270270.27027027' });
  assert.equal(row[12], '270270270.27027027');
});

test('V59: last four characters of the payout account, spaces ignored', () => {
  assert.equal(accountTail('DE89 3704 0044 0532 0143 12'), '4312');
  assert.equal(accountTail('GB29 NWBK 6016 1331 9268 21'), '6821');
  assert.equal(accountTail(''), '');
  assert.equal(accountTail(null), '');
});

test('V81: client CSV period columns carry local dates and the time zone', () => {
  const a = historyPeriodColumns('2026-12-28', '2026-12-28', 'Asia/Jerusalem', 'UTC+2');
  const b = historyPeriodColumns('2026-12-28', '2026-12-29', 'Asia/Jerusalem', 'UTC+2');
  assert.deepEqual(a.header, ['Period from (local date)', 'Period to (local date)', 'Time zone']);
  assert.deepEqual(a.values, ['2026-12-28', '2026-12-28', 'Asia/Jerusalem, UTC+2']);
  assert.notDeepEqual(a.values, b.values);
  assert.deepEqual(historyPeriodColumns('', '', 'Europe/Prague', 'UTC+1').values, ['Any', 'Any', 'Europe/Prague, UTC+1']);
});
