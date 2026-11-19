'use strict';
// Test doubles. Nothing in the suite touches the network: installFetch
// replaces globalThis.fetch for one test, and any URL without a route fails
// that test.

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { b58enc } = require('../lib/solana.js');

/** A deterministic, valid Solana address for a test label. */
function addr(label) {
  return b58enc(createHash('sha256').update(String(label)).digest());
}

/** A JSON Response. */
function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

/** A fetch that never settles until its AbortSignal fires. */
function hang(_url, init) {
  return new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  });
}

/**
 * Replace fetch for the duration of test `t`.
 *
 * @param {import('node:test').TestContext} t
 * @param {Array<[RegExp | ((url: string, init: RequestInit) => boolean), (url: string, init: RequestInit) => Response | Promise<Response>]>} routes
 * @returns {{ calls: Array<{ url: string, init: RequestInit }> }}
 */
function installFetch(t, routes) {
  const calls = [];
  const unmatched = [];
  t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    for (const [match, respond] of routes) {
      const hit = typeof match === 'function' ? match(url, init) : match.test(url);
      if (hit) return respond(url, init);
    }
    unmatched.push(url);
    throw new Error(`unexpected fetch in test: ${url}`);
  });
  t.after(() => assert.deepEqual(unmatched, [], 'test made fetch calls with no mock route'));
  return { calls };
}

/** Body of a Solana getAccountInfo request, or null for any other call. */
function rpcAddress(init) {
  if (init?.method !== 'POST') return null;
  return JSON.parse(init.body).params[0];
}

/** A Solana getAccountInfo reply. */
function rpcAccount(value) {
  return json({ jsonrpc: '2.0', id: 1, result: { context: { slot: 1 }, value } });
}

/** Run a Vercel-style handler against a minimal req/res pair. */
async function invoke(handler, query) {
  const headers = {};
  const res = {
    statusCode: 200,
    body: undefined,
    setHeader(name, value) { headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ query }, res);
  return { status: res.statusCode, body: res.body, headers };
}

module.exports = { addr, json, hang, installFetch, rpcAddress, rpcAccount, invoke };
