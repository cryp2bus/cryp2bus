// QA wave 2, package 5: the lead form reports server errors instead of "Request received" (V62).
import './alias-hooks.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = undefined;
globalThis.__c2bTest = true;
const { submitLead, LeadRejected } = await import('../src/lib/submitLead.js');

function mockFetch(responses) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return new Response(next.body, { status: next.status, headers: { 'Content-Type': next.type || 'text/plain' } });
  };
  return calls;
}

const lead = { email: 'qa@example.test', consent: true };

test('V62: HTTP 503 with a text body is an error, sent once', async () => {
  const calls = mockFetch([{ status: 503, body: 'Service Unavailable' }]);
  await assert.rejects(submitLead(lead), (e) => e instanceof LeadRejected && /try again/i.test(e.message));
  assert.equal(calls.length, 1);
});

test('V62: HTTP 503 with a JSON body is an error, sent once', async () => {
  const calls = mockFetch([{ status: 503, body: JSON.stringify({ message: 'unavailable' }), type: 'application/json' }]);
  await assert.rejects(submitLead(lead), LeadRejected);
  assert.equal(calls.length, 1);
});

test('V62: a network failure is an error, not a silent success', async () => {
  const calls = mockFetch([new TypeError('Failed to fetch')]);
  await assert.rejects(submitLead(lead), LeadRejected);
  assert.equal(calls.length, 1);
});

test('V62: HTTP 200 confirms acceptance', async () => {
  const calls = mockFetch([{ status: 200, body: JSON.stringify({ result: 'ok' }), type: 'application/json' }]);
  assert.equal(await submitLead(lead), true);
  assert.equal(calls.length, 1);
});

test('V62: validation and captcha rejections keep their messages', async () => {
  mockFetch([{ status: 400, body: JSON.stringify({ result: 'error', error: 'captcha' }), type: 'application/json' }]);
  await assert.rejects(submitLead(lead), /anti-bot/);
  mockFetch([{ status: 429, body: '' }]);
  await assert.rejects(submitLead(lead), /Too many/);
});
