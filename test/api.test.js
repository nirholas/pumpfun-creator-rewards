'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fees = require('../api/fees.js');
const earnings = require('../api/earnings.js');
const { json, installFetch, rpcAccount, invoke } = require('./helpers.js');

const PFEE_PROGRAM = 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ';
const github = (id) => [/api\.github\.com\/users\//, () => json({ id })];
const rpc = (respond) => [/solana\.com/, respond];

test('fees: a missing q is a 400', async () => {
  const r = await invoke(fees, {});
  assert.equal(r.status, 400);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.deepEqual(r.body, { error: 'missing query param `q`' });
});

test('fees: a non-numeric id for an id-only platform is a 400, not a 502', async () => {
  const r = await invoke(fees, { q: 'tiktok:someone' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /numeric user ID/);
});

test('fees: a social account with no vault is a 404', async (t) => {
  installFetch(t, [github(1234567), rpc(() => rpcAccount(null))]);
  const r = await invoke(fees, { q: 'github:someone' });
  assert.equal(r.status, 404);
  assert.match(r.body.error, /No pump.fun creator vault found/);
});

test('fees: an RPC failure is reported as one, not as "no vault"', async (t) => {
  t.mock.method(console, 'error', () => {});
  installFetch(t, [github(1234567), rpc(() => new Response('busy', { status: 429 }))]);
  const r = await invoke(fees, { q: 'github:someone' });
  assert.equal(r.status, 503);
  assert.equal(r.body.error, 'Solana RPC is rate-limiting requests, try again shortly');
});

test('fees: a JSON-RPC error reply is a 502', async (t) => {
  t.mock.method(console, 'error', () => {});
  installFetch(t, [github(1234567), rpc(() => json({ jsonrpc: '2.0', id: 1, error: { code: -32005, message: 'x' } }))]);
  const r = await invoke(fees, { q: 'github:someone' });
  assert.equal(r.status, 502);
  assert.equal(r.body.error, 'Solana RPC returned an error');
});

test('fees: GitHub rate-limiting is a 502, not "user not found"', async (t) => {
  t.mock.method(console, 'error', () => {});
  installFetch(t, [[/api\.github\.com/, () => new Response('rate limited', { status: 403 })]]);
  const r = await invoke(fees, { q: 'github:someone' });
  assert.equal(r.status, 502);
  assert.equal(r.body.error, 'GitHub returned HTTP 403');
});

test('earnings: an upstream 500 becomes a 502 without the upstream URL or body', async (t) => {
  t.mock.method(console, 'error', () => {});
  installFetch(t, [
    [/frontend-api-v3\.pump\.fun\/users\//, () => json({ address: 'G7kMSSkTWt5wP2UrqV5RWq9kuuppihXfCRmrmvTc56TH', username: 'alice' })],
    [/swap-api\.pump\.fun/, () => new Response('Traceback (most recent call last)', { status: 500 })],
  ]);
  const r = await invoke(earnings, { q: 'alice' });
  assert.equal(r.status, 502);
  assert.equal(r.body.error, 'swap-api.pump.fun returned HTTP 500');
});

test('fees: a social vault owned by the pfee program resolves', async (t) => {
  installFetch(t, [
    github(1234567),
    rpc(() => rpcAccount({ owner: PFEE_PROGRAM, lamports: 1, data: ['', 'base64'] })),
    [/\/totals$/, () => json({ shareholderClaimed: { lamports: '0', sol: '0', usd: '0' } })],
    [/\/shares\?/, () => json({ items: [], pagination: { hasMore: false } })],
  ]);
  const r = await invoke(fees, { q: 'github:someone' });
  assert.equal(r.status, 200);
  assert.equal(r.body.resolved.type, 'social');
  assert.equal(r.body.resolved.wallet, 'G7kMSSkTWt5wP2UrqV5RWq9kuuppihXfCRmrmvTc56TH');
  assert.equal(r.body.resolved.numericId, '1234567');
});

test('fees: input that is not an address or username is a 400 with no upstream call', async (t) => {
  installFetch(t, []);
  for (const q of ['..', '../coins-v2', 'a b', 'pump:..', 'github:-bad', 'x:not a handle', 'constructor:foo']) {
    const r = await invoke(fees, { q });
    assert.equal(r.status, 400, q);
  }
});

test('fees: a repeated q is a 400', async () => {
  const r = await invoke(fees, { q: ['a', 'b'] });
  assert.equal(r.status, 400);
});

test('fees: an upstream profile with a non-address wallet is refused', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { calls } = installFetch(t, [
    [/frontend-api-v3\.pump\.fun\/users\//, () => json({ address: '..', username: 'mallory' })],
  ]);
  const r = await invoke(fees, { q: 'mallory' });
  assert.equal(r.status, 502);
  assert.equal(calls.length, 1, 'nothing is fetched with the bad wallet');
});

test('fees: an unknown bare name falls back to GitHub only when it is a valid GitHub login', async (t) => {
  const { calls } = installFetch(t, [
    [/frontend-api-v3\.pump\.fun\/users\//, () => new Response('', { status: 404 })],
    [/api\.github\.com/, () => new Response('', { status: 404 })],
  ]);
  assert.equal((await invoke(fees, { q: 'no_such_user' })).status, 404);
  assert.equal(calls.filter((c) => c.url.includes('github')).length, 0, 'underscores are not valid in GitHub logins');

  assert.equal((await invoke(fees, { q: 'no-such-user' })).status, 404);
  assert.equal(calls.filter((c) => c.url.includes('github')).length, 1);
});

test('SOLANA_RPC_URL replaces the public RPC and never appears in errors', async (t) => {
  t.mock.method(console, 'error', () => {});
  const logged = console.error;
  const previous = process.env.SOLANA_RPC_URL;
  process.env.SOLANA_RPC_URL = 'https://rpc.example.test/?api-key=SECRET';
  const path = require.resolve('../lib/pump.js');
  const handlerPath = require.resolve('../api/fees.js');
  delete require.cache[path];
  delete require.cache[handlerPath];
  t.after(() => {
    if (previous === undefined) delete process.env.SOLANA_RPC_URL;
    else process.env.SOLANA_RPC_URL = previous;
    delete require.cache[path];
    delete require.cache[handlerPath];
  });

  const { calls } = installFetch(t, [github(1234567), [/rpc\.example\.test/, () => new Response('down', { status: 500 })]]);
  const r = await invoke(require('../api/fees.js'), { q: 'github:someone' });
  assert.equal(r.status, 502);
  assert.ok(calls.some((c) => c.url.startsWith('https://rpc.example.test/')));
  assert.doesNotMatch(JSON.stringify(r.body), /SECRET/);
  for (const call of logged.mock.calls) assert.doesNotMatch(call.arguments.join(' '), /SECRET/);
});
