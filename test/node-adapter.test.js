'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const { createApiMiddleware } = require('../lib/node-adapter.js');

async function listen(middleware) {
  const server = http.createServer((req, res) => {
    middleware(req, res, () => {
      res.statusCode = 299;
      res.end('fell through');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

function rawRequest(port, text) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(text));
    let data = '';
    socket.on('data', (chunk) => { data += chunk; });
    socket.on('end', () => resolve(data));
    socket.on('error', reject);
  });
}

const routes = {
  '/api/echo': () => (req, res) => res.status(200).json({ query: req.query }),
  '/api/boom': () => async () => { throw new Error('secret internal detail'); },
};

test('routes /api requests and passes the query through', async (t) => {
  const { server, base } = await listen(createApiMiddleware({ routes }));
  t.after(() => server.close());

  const res = await fetch(`${base}/api/echo?q=abc&cursor=1`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /application\/json/);
  assert.deepEqual(await res.json(), { query: { q: 'abc', cursor: '1' } });
});

test('falls through for non-API paths and 404s unknown API paths', async (t) => {
  const { server, base } = await listen(createApiMiddleware({ routes }));
  t.after(() => server.close());

  assert.equal((await fetch(`${base}/index.html`)).status, 299);

  const res = await fetch(`${base}/api/nope`);
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), { error: 'no such endpoint: /api/nope' });
});

test('rejects methods other than GET and HEAD', async (t) => {
  const { server, base } = await listen(createApiMiddleware({ routes }));
  t.after(() => server.close());

  const res = await fetch(`${base}/api/echo`, { method: 'POST' });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('allow'), 'GET, HEAD');
});

test('a handler that throws gets a generic 500, not its error message', async (t) => {
  const { server, base } = await listen(createApiMiddleware({ routes }));
  t.after(() => server.close());
  t.mock.method(console, 'error', () => {});

  const res = await fetch(`${base}/api/boom`);
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'internal error' });
});

test('a malformed Host header does not crash the server', async (t) => {
  const { server, base } = await listen(createApiMiddleware({ routes }));
  t.after(() => server.close());

  const reply = await rawRequest(
    server.address().port,
    'GET /api/echo?q=1 HTTP/1.1\r\nHost: a b\r\nConnection: close\r\n\r\n'
  );
  assert.match(reply, /^HTTP\/1\.1 200/);

  const res = await fetch(`${base}/api/echo?q=2`);
  assert.equal(res.status, 200);
});
