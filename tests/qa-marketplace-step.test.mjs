// QA wave 1: trade room step (V01), seller payout account wording (V02), offers list (V09), time zone label (V58).
import test from 'node:test';
import assert from 'node:assert/strict';
import { tradeStep, sellerReceiveAccount, offerSummary } from '../src/lib/c2b/tradeStep.js';
import { crypto8 } from '../src/lib/c2b/config.js';


test('V01 header step follows role and status', () => {
  assert.match(tradeStep({ trade: { status: 'payment_reported' }, side: 'buyer' }).text, /Waiting for the seller/);
  assert.match(tradeStep({ trade: { status: 'payment_reported' }, side: 'seller' }).text, /Check your account/);
  assert.match(tradeStep({ trade: { status: 'activated' }, side: 'seller' }).text, /^Deposit the crypto/);
  assert.match(tradeStep({ trade: { status: 'activated' }, side: 'buyer' }).text, /Do not pay/);
  const prepared = tradeStep({ trade: { status: 'activated' }, side: 'seller', movements: [{ purpose: 'escrow_in', status: 'prepared' }] });
  assert.equal(prepared.key, 'seller_deposit_prepared');
  assert.match(prepared.text, /Do not send it again/);
  const voided = tradeStep({ trade: { status: 'activated' }, side: 'seller', movements: [{ purpose: 'escrow_in', status: 'voided' }] });
  assert.equal(voided.key, 'seller_deposit');
});

test('V01 closed, disputed and open-case trades never ask to transfer funds', () => {
  for (const side of ['seller', 'buyer']) {
    for (const status of ['completed', 'cancelled', 'expired', 'disputed']) {
      const s = tradeStep({ trade: { status }, side });
      assert.ok(!/^(Pay|Deposit the)/.test(s.text), `${side} ${status}: ${s.text}`);
      assert.match(s.text, /No further|Do not send/);
    }
    const open = tradeStep({ trade: { status: 'escrow_funded' }, side, caseOpen: true });
    assert.equal(open.key, 'dispute');
    assert.match(open.text, /Do not send any further payment/);
  }
});

test('V02 seller payout account wording', () => {
  assert.equal(sellerReceiveAccount({ receive_account: 'Treasury', holder_name: 'Seller GmbH', is_own: true }), 'your account “Treasury”');
  assert.equal(sellerReceiveAccount({ receive_account: 'Supplier EUR', holder_name: 'Demo Parts Ltd', is_own: false }), 'the account of Demo Parts Ltd (third party) “Supplier EUR”');
  const legacy = sellerReceiveAccount({ receive_account: 'Supplier EUR' });
  assert.equal(legacy, 'the account “Supplier EUR”');
  assert.ok(!legacy.includes('your account'));
});

test('V09 offers list never prints undefined', () => {
  const missing = offerSummary({ id: 'abcdef12-0000', amount: 100, mp_orders: null }, crypto8).join(' · ');
  assert.ok(!missing.includes('undefined'), missing);
  assert.match(missing, /Offer abcdef12 · 100 · order details unavailable/);
  const rpc = offerSummary({ id: 'x', amount: 100, order_ref: 'ORD-000007', order_asset: 'USDT' }, crypto8).join(' · ');
  assert.equal(rpc, 'ORD-000007 · 100 USDT');
  const embedded = offerSummary({ id: 'x', amount: 0.5, mp_orders: { ref: 'ORD-000008', asset: 'BTC' } }, crypto8).join(' · ');
  assert.equal(embedded, 'ORD-000008 · 0.5 BTC');
});

test('V58 time zone offset label', async () => {
  const { formatDateTz } = await import('../src/lib/c2b/config.js');
  const before = process.env.TZ;
  process.env.TZ = 'Asia/Jerusalem';
  assert.equal(formatDateTz('2026-12-29T08:00:00Z'), '29 Dec 2026, 10:00 UTC+2');
  process.env.TZ = 'Europe/Berlin';
  assert.equal(formatDateTz('2026-12-29T08:00:00Z'), '29 Dec 2026, 09:00 UTC+1');
  process.env.TZ = 'Asia/Kolkata';
  assert.match(formatDateTz('2026-12-29T08:00:00Z'), /UTC\+5:30$/);
  process.env.TZ = before;
});
