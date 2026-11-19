'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCache, mapLimit } = require('../lib/cache.js');

test('cache returns a fresh value without calling fn again, and refetches after the TTL', async () => {
  let t = 0;
  const cache = createCache({ now: () => t });
  let calls = 0;
  const fn = async () => ++calls;

  assert.equal(await cache.get('k', 100, fn), 1);
  t = 99;
  assert.equal(await cache.get('k', 100, fn), 1);
  t = 100;
  assert.equal(await cache.get('k', 100, fn), 2);
});

test('concurrent callers share one in-flight call', async () => {
  const cache = createCache();
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const fn = async () => { calls++; await gate; return 'v'; };

  const both = Promise.all([cache.get('k', 1000, fn), cache.get('k', 1000, fn)]);
  release();
  assert.deepEqual(await both, ['v', 'v']);
  assert.equal(calls, 1);
});

test('a rejected call is not cached', async () => {
  const cache = createCache();
  let calls = 0;
  const fn = async () => {
    calls++;
    if (calls === 1) throw new Error('flaky');
    return 'ok';
  };
  await assert.rejects(cache.get('k', 1000, fn), /flaky/);
  assert.equal(await cache.get('k', 1000, fn), 'ok');
  assert.equal(calls, 2);
});

test('the cache never grows past maxEntries, even when nothing has expired', async () => {
  const cache = createCache({ maxEntries: 3 });
  for (let i = 0; i < 10; i++) await cache.get(`k${i}`, 60_000, async () => i);
  assert.equal(cache.size, 3);
  // The newest entries survive.
  let called = false;
  assert.equal(await cache.get('k9', 60_000, async () => { called = true; }), 9);
  assert.equal(called, false);
});

test('mapLimit preserves order and caps concurrency', async () => {
  let inFlight = 0;
  let peak = 0;
  const out = await mapLimit([5, 1, 4, 2, 3], 2, async (n) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, n));
    inFlight--;
    return n * 10;
  });
  assert.deepEqual(out, [50, 10, 40, 20, 30]);
  assert.equal(peak, 2);
  assert.deepEqual(await mapLimit([], 4, async () => 1), []);
});
