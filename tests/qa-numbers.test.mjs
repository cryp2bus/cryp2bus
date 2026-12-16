// QA 15 Dec 2026: decimal parsing, rounding parity with PostgreSQL, wallet networks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDecimal, roundHalfUp, walletMatchesAsset, networksFor } from '../src/lib/c2b/numbers.js';

test('parseDecimal accepts comma and dot decimals', () => {
  const cases = [['1234.56', 1234.56], ['1234,56', 1234.56], ['1 234,56', 1234.56], ['1.234,56', 1234.56], ['1,234.56', 1234.56], ['2,5', 2.5], ['0,001', 0.001], ['-1', -1]];
  for (const [input, want] of cases) assert.equal(parseDecimal(input), want, input);
  for (const bad of ['abc', '', '1,2,3', '€5', '1e3', '12.']) assert.ok(Number.isNaN(parseDecimal(bad)), bad);
});

test('roundHalfUp matches PostgreSQL round (half away from zero)', () => {
  assert.equal(roundHalfUp(0.505, 2), 0.51);
  assert.equal(roundHalfUp(1.005, 2), 1.01);
  assert.equal(roundHalfUp(0.285, 2), 0.29);
  assert.equal(roundHalfUp(1.235, 2), 1.24);
  assert.equal(roundHalfUp(404.0098995, 6), 404.0099);
  assert.equal(roundHalfUp(2.3844375, 6), 2.384438);
});

test('wallet network must carry the asset', () => {
  assert.equal(walletMatchesAsset('BTC', 'Ethereum (ERC-20)'), false);
  assert.equal(walletMatchesAsset('BTC', 'Bitcoin'), true);
  assert.equal(walletMatchesAsset('USDT', 'Bitcoin'), false);
  assert.equal(walletMatchesAsset('USDT', 'Ethereum (ERC-20)'), true);
  assert.equal(walletMatchesAsset('ETH', 'Bitcoin'), false);
  const all = ['Ethereum (ERC-20)', 'Tron (TRC-20)', 'Bitcoin', 'Polygon', 'Solana', 'Other'];
  assert.deepEqual(networksFor('BTC', all), ['Bitcoin', 'Other']);
  assert.ok(!networksFor('USDC', all).includes('Bitcoin'));
});
