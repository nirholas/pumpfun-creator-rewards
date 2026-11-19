'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sendOk, sendError } = require('../lib/http.js');
const { InputError, NotFoundError, UpstreamError } = require('../lib/errors.js');
const { invoke } = require('./helpers.js');

const run = (fn) => invoke(async (_req, res) => fn(res), {});

test('sendOk sets the cache policy', async () => {
  const r = await run((res) => sendOk(res, { a: 1 }, 'public, s-maxage=15'));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { a: 1 });
  assert.equal(r.headers['cache-control'], 'public, s-maxage=15');
});

test('sendError uses the status an ApiError carries and never caches', async (t) => {
  t.mock.method(console, 'error', () => {});
  for (const [err, status] of [
    [new InputError('bad'), 400],
    [new NotFoundError('gone'), 404],
    [new UpstreamError(502, 'upstream broke'), 502],
    [new UpstreamError(504, 'upstream slow'), 504],
  ]) {
    const r = await run((res) => sendError(res, err));
    assert.equal(r.status, status);
    assert.deepEqual(r.body, { error: err.message });
    assert.equal(r.headers['cache-control'], 'no-store');
  }
});

test('sendError forwards Retry-After', async (t) => {
  t.mock.method(console, 'error', () => {});
  const r = await run((res) => sendError(res, new UpstreamError(503, 'busy', { retryAfter: 2.5 })));
  assert.equal(r.headers['retry-after'], '3');
});

test('sendError hides the message of an unexpected error', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const r = await run((res) => sendError(res, new TypeError('Cannot read properties of undefined')));
  assert.equal(r.status, 500);
  assert.deepEqual(r.body, { error: 'internal error' });
  assert.equal(logged.mock.callCount(), 1);
});
