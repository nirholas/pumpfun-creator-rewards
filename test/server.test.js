'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAppServer, envInt } = require('../server.js');

async function start(t, options = {}) {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'pcr-dist-'));
  fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>app</title>');
  fs.writeFileSync(path.join(dist, 'assets', 'app-abc123.js'), 'console.log(1)');

  const server = createAppServer({ dist, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    fs.rmSync(dist, { recursive: true, force: true });
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test('every response carries the security headers', async (t) => {
  const base = await start(t);
  for (const p of ['/', '/health', '/api/nope']) {
    const res = await fetch(base + p);
    assert.match(res.headers.get('content-security-policy'), /script-src 'self'/, p);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', p);
    assert.equal(res.headers.get('x-frame-options'), 'DENY', p);
  }
});

test('/health is a plain uncached ok', async (t) => {
  const base = await start(t);
  const res = await fetch(`${base}/health`);
  assert.equal(await res.text(), 'ok');
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('hashed assets are cached forever, the page and deep links revalidate', async (t) => {
  const base = await start(t);
  assert.equal((await fetch(`${base}/assets/app-abc123.js`)).headers.get('cache-control'), 'public, max-age=31536000, immutable');

  const deep = await fetch(`${base}/some/deep/link`);
  assert.equal(deep.status, 200);
  assert.match(await deep.text(), /<title>app<\/title>/);
  assert.equal(deep.headers.get('cache-control'), 'public, max-age=0, must-revalidate');
});

test('rate limiting can be switched off', async (t) => {
  const base = await start(t, { rateLimitPerMinute: 0 });
  const res = await fetch(`${base}/api/nope`);
  assert.equal(res.headers.get('ratelimit-limit'), null);
});

test('envInt parses non-negative integers and refuses anything else', () => {
  assert.equal(envInt({}, 'PORT', 8080), 8080);
  assert.equal(envInt({ PORT: '' }, 'PORT', 8080), 8080);
  assert.equal(envInt({ PORT: '3000' }, 'PORT', 8080), 3000);
  assert.equal(envInt({ RATE_LIMIT_PER_MINUTE: '0' }, 'RATE_LIMIT_PER_MINUTE', 60), 0);
  for (const bad of ['abc', '-1', '1.5', ' 80']) {
    assert.throws(() => envInt({ PORT: bad }, 'PORT', 8080), /non-negative integer/);
  }
});
