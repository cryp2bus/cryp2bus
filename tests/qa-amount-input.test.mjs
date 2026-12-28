// QA wave 1 package 3: amount classification (V06, V12, V13, V15), cent steps (V14), non-breaking units (V42).
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectAmount, parseDecimal, recognizedText, stepCents, nbspUnit } from '../src/lib/c2b/numbers.js';

test('parseDecimal rule is unchanged', () => {
  assert.equal(parseDecimal('12,000'), 12);
  assert.equal(parseDecimal('12,000.00'), 12000);
  assert.equal(parseDecimal('1 234,56'), 1234.56);
});

test('V12 tab and line breaks are not glued into one number', () => {
  for (const s of ['12\t34', '12\n34', '12\r\n34']) assert.equal(inspectAmount(s).status, 'multiple', JSON.stringify(s));
  assert.equal(inspectAmount('1 234,56').status, 'ok');
});

test('V13 incomplete and invalid amounts are distinct from zero', () => {
  assert.equal(inspectAmount('12,').status, 'incomplete');
  assert.equal(inspectAmount('12.').status, 'incomplete');
  assert.equal(inspectAmount('12.34.56').status, 'invalid');
  assert.equal(inspectAmount('76a43').status, 'invalid');
  assert.equal(inspectAmount('0').status, 'zero');
  assert.equal(inspectAmount('-72.10').status, 'negative');
  assert.equal(inspectAmount('').status, 'empty');
  assert.equal(inspectAmount('12,0').value, 12);
});

test('V06 ambiguous comma is flagged and recognized value is shown', () => {
  const a = inspectAmount('12,000');
  assert.equal(a.ambiguous, true);
  assert.equal(recognizedText(a.value), '12');
  assert.equal(inspectAmount('12,000.00').ambiguous, false);
  assert.equal(recognizedText(inspectAmount('12,000.00').value), '12000');
  assert.equal(inspectAmount('46,407').ambiguous, true);
  assert.equal(inspectAmount('12,5').ambiguous, false);
});

test('V14 arrows step by one cent', () => {
  assert.equal(stepCents(10.25, -1), '10.24');
  assert.equal(stepCents(10.24, 1), '10.25');
  assert.equal(stepCents(parseDecimal('10,25'), -1), '10.24');
  assert.equal(stepCents(0.01, -1), '0.00');
  assert.equal(stepCents(0, -1), '0.00');
});

test('V42 number and currency stay together', () => {
  assert.equal(nbspUnit('11.85 EUR'), '11.85\u00a0EUR');
  assert.equal(nbspUnit('The invoice lists more than one total (10 EUR; 11.85 USD).'), 'The invoice lists more than one total (10\u00a0EUR; 11.85\u00a0USD).');
});
