'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createRateLimiter, clientAddress } = require('../lib/rate-limit.js');
const { createApiMiddleware } = require('../lib/node-adapter.js');

test('allows `limit` requests per window, then refuses until it resets', () => {
  let t = 0;
  const limiter = createRateLimiter({ limit: 2, windowMs: 10_000, now: () => t });

  assert.deepEqual(limiter.hit('a'), { allowed: true, limit: 2, remaining: 1, resetSeconds: 10 });
  assert.equal(limiter.hit('a').allowed, true);
  t = 4_000;
  assert.deepEqual(limiter.hit('a'), { allowed: false, limit: 2, remaining: 0, resetSeconds: 6 });
  assert.equal(limiter.hit('b').allowed, true, 'clients are counted separately');

  t = 10_000;
  assert.equal(limiter.hit('a').allowed, true);
});

test('tracks at most maxKeys clients', () => {
  const t = 0;
  const limiter = createRateLimiter({ limit: 1, maxKeys: 2, now: () => t });
  limiter.hit('a');
  limiter.hit('b');
  limiter.hit('c'); // evicts the oldest open window ("a")
  assert.equal(limiter.hit('a').allowed, true);
  assert.equal(limiter.hit('c').allowed, false);
});

test('clientAddress trusts only the proxy-appended X-Forwarded-For entries', () => {
  const req = (xff) => ({ headers: xff === undefined ? {} : { 'x-forwarded-for': xff }, socket: { remoteAddress: '10.0.0.1' } });

  assert.equal(clientAddress(req('6.6.6.6, 1.2.3.4'), 1), '1.2.3.4', 'a forged left entry is ignored');
  assert.equal(clientAddress(req('6.6.6.6, 1.2.3.4, 35.0.0.1'), 2), '1.2.3.4');
  assert.equal(clientAddress(req('1.2.3.4'), 2), '1.2.3.4');
  assert.equal(clientAddress(req(undefined), 1), '10.0.0.1');
  assert.equal(clientAddress(req('1.2.3.4'), 0), '10.0.0.1', 'with no trusted proxy the header is ignored');
});

test('the API middleware answers 429 with Retry-After once a client is over the limit', async (t) => {
  const routes = { '/api/ok': () => (req, res) => res.status(200).json({ ok: true }) };
  const middleware = createApiMiddleware({ routes, limiter: createRateLimiter({ limit: 1 }) });
  const server = http.createServer((req, res) => middleware(req, res, () => res.end('static')));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const first = await fetch(`${base}/api/ok`);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('ratelimit-remaining'), '0');

  const second = await fetch(`${base}/api/ok`);
  assert.equal(second.status, 429);
  assert.equal(second.headers.get('retry-after'), '60');
  assert.deepEqual(await second.json(), { error: 'too many requests, slow down' });

  assert.equal((await fetch(`${base}/index.html`)).status, 200, 'static files are not limited');
});
