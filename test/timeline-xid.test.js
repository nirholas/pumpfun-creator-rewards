'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const timeline = require('../api/timeline.js');
const xid = require('../api/xid.js');
const { addr, json, installFetch, invoke } = require('./helpers.js');

test('timeline: returns the coin and one page of events, forwarding the cursor', async (t) => {
  const mint = addr('tl-coin');
  const { calls } = installFetch(t, [
    [/coins-v2\//, () => json({ mint, name: 'Coin', symbol: 'C', image_uri: 'https://img.test/c.png', creator: addr('tl-creator') })],
    [/\/timeline\?/, () => json({ items: [{ eventType: 'coin_created' }], pagination: { hasMore: true, nextCursor: 'n2' } })],
  ]);

  const r = await invoke(timeline, { q: mint, cursor: 'abc' });
  assert.equal(r.status, 200);
  assert.equal(r.body.coin.mint, mint);
  assert.equal(r.body.coin.image, 'https://img.test/c.png');
  assert.deepEqual(r.body.items, [{ eventType: 'coin_created' }]);
  assert.deepEqual(r.body.pagination, { hasMore: true, nextCursor: 'n2' });

  const tlUrl = new URL(calls.find((c) => c.url.includes('/timeline')).url);
  assert.equal(tlUrl.searchParams.get('cursor'), 'abc');
  assert.equal(tlUrl.searchParams.get('limit'), '50');
});

test('timeline: q must be a mint address', async (t) => {
  installFetch(t, []);
  for (const q of [undefined, '..', 'not-a-mint']) {
    assert.equal((await invoke(timeline, { q })).status, 400, String(q));
  }
});

test('timeline: an unknown coin is a 404', async (t) => {
  installFetch(t, [
    [/coins-v2\//, () => new Response('', { status: 404 })],
    [/\/timeline\?/, () => new Response('', { status: 404 })],
  ]);
  const r = await invoke(timeline, { q: addr('missing-coin') });
  assert.equal(r.status, 404);
  assert.deepEqual(r.body, { error: 'coin not found' });
});

test('timeline: an upstream failure is a 502, not "coin not found"', async (t) => {
  t.mock.method(console, 'error', () => {});
  installFetch(t, [
    [/coins-v2\//, () => new Response('oops', { status: 500 })],
    [/\/timeline\?/, () => json({ items: [] })],
  ]);
  const r = await invoke(timeline, { q: addr('broken-coin') });
  assert.equal(r.status, 502);
});

test('xid: resolves from the X profile page', async (t) => {
  installFetch(t, [[/^https:\/\/x\.com\/jack$/, () => new Response('..."id_str":"12"...', { status: 200 })]]);
  const r = await invoke(xid, { username: '@jack' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { id: '12', username: 'jack' });
});

test('xid: falls back to Nitter when X fails or hangs', async (t) => {
  installFetch(t, [
    [/^https:\/\/x\.com\//, () => new Response('', { status: 403 })],
    [/nitter\.privacyredirect\.com/, () => { throw new TypeError('fetch failed'); }],
    [/nitter\.poast\.org/, () => new Response('<a href="/i/user/44196397">', { status: 200 })],
  ]);
  const r = await invoke(xid, { username: 'jack' });
  assert.equal(r.body.id, '44196397');
});

test('xid: 404 when no source knows the handle, 400 for a malformed one', async (t) => {
  installFetch(t, [[() => true, () => new Response('', { status: 404 })]]);
  const missing = await invoke(xid, { username: 'nobody_here' });
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error, 'X user @nobody_here not found');

  assert.equal((await invoke(xid, { username: '../etc' })).status, 400);
  assert.equal((await invoke(xid, {})).status, 400);
});

test('xid: every scrape is bounded by a timeout signal', async (t) => {
  const { calls } = installFetch(t, [[() => true, () => new Response('', { status: 404 })]]);
  await invoke(xid, { username: 'bounded' });
  assert.equal(calls.length, 4, 'x.com plus three Nitter instances');
  for (const call of calls) assert.ok(call.init.signal instanceof AbortSignal, call.url);
});
