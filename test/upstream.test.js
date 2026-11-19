'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { getJson, postJson } = require('../lib/upstream.js');
const { NotFoundError, UpstreamError } = require('../lib/errors.js');
const { json, hang, installFetch } = require('./helpers.js');

const URL_ = 'https://api.example.test/v1/thing?secret=1';

test('getJson parses a JSON body and sends the given headers', async (t) => {
  const { calls } = installFetch(t, [[/example\.test/, () => json({ ok: 1 })]]);
  assert.deepEqual(await getJson(URL_, { headers: { accept: 'application/json' } }), { ok: 1 });
  assert.equal(calls[0].init.headers.accept, 'application/json');
  assert.ok(calls[0].init.signal instanceof AbortSignal, 'every call carries a timeout signal');
});

test('getJson maps a timeout to a 504 UpstreamError', async (t) => {
  installFetch(t, [[/example\.test/, hang]]);
  await assert.rejects(getJson(URL_, { timeoutMs: 20 }), (err) => {
    assert.ok(err instanceof UpstreamError);
    assert.equal(err.status, 504);
    assert.equal(err.message, 'api.example.test timed out');
    return true;
  });
});

test('getJson maps a network failure to a 502', async (t) => {
  installFetch(t, [[/example\.test/, () => { throw new TypeError('fetch failed'); }]]);
  await assert.rejects(getJson(URL_), { name: 'UpstreamError', status: 502, message: 'api.example.test is unreachable' });
});

test('getJson maps upstream statuses and keeps the URL and body out of the message', async (t) => {
  installFetch(t, [
    [/status=500/, () => new Response('<html>stack trace</html>', { status: 500 })],
    [/status=429/, () => new Response('slow down', { status: 429, headers: { 'retry-after': '7' } })],
    [/status=404/, () => new Response('nope', { status: 404 })],
  ]);

  await assert.rejects(getJson('https://api.example.test/?status=500'), (err) => {
    assert.equal(err.status, 502);
    assert.equal(err.message, 'api.example.test returned HTTP 500');
    assert.match(err.detail, /stack trace/, 'the body is kept for the server log');
    return true;
  });
  await assert.rejects(getJson('https://api.example.test/?status=429'), (err) => {
    assert.equal(err.status, 503);
    assert.equal(err.retryAfter, 7);
    return true;
  });
  await assert.rejects(getJson('https://api.example.test/?status=404'), (err) => {
    assert.ok(err instanceof NotFoundError);
    assert.doesNotMatch(err.message, /\?status/);
    return true;
  });
});

test('getJson honours allow404 and allowEmpty', async (t) => {
  installFetch(t, [
    [/missing/, () => new Response('', { status: 404 })],
    [/empty/, () => new Response('', { status: 200 })],
  ]);
  assert.equal(await getJson('https://api.example.test/missing', { allow404: true }), null);
  assert.equal(await getJson('https://api.example.test/empty', { allowEmpty: true }), null);
  await assert.rejects(getJson('https://api.example.test/empty'), { status: 502, message: /empty response/ });
});

test('getJson rejects a non-JSON body with a 502', async (t) => {
  installFetch(t, [[/example\.test/, () => new Response('<!doctype html>', { status: 200 })]]);
  await assert.rejects(getJson(URL_), { status: 502, message: 'api.example.test returned invalid JSON' });
});

test('postJson labels errors with `name` instead of the URL', async (t) => {
  installFetch(t, [[/rpc\.example\.test/, () => new Response('', { status: 500 })]]);
  await assert.rejects(postJson('https://rpc.example.test/KEY123', { a: 1 }, { name: 'Solana RPC' }), (err) => {
    assert.equal(err.message, 'Solana RPC returned HTTP 500');
    assert.doesNotMatch(err.detail, /KEY123/);
    return true;
  });
});
