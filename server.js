'use strict';
// Production server: static UI from dist/ + the /api/* handlers.
// One container, no CDN in front, so it also owns the cache headers.

const http = require('node:http');
const path = require('node:path');
const sirv = require('sirv');
const { createApiMiddleware } = require('./lib/node-adapter.js');
const { createRateLimiter, clientAddress } = require('./lib/rate-limit.js');

// A non-negative integer from the environment, or `fallback` when unset.
// Anything else stops startup rather than running with a silent default.
function envInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be a non-negative integer, got ${JSON.stringify(raw)}`);
  return Number(raw);
}

const PORT = envInt('PORT', 8080);
const RATE_LIMIT_PER_MINUTE = envInt('RATE_LIMIT_PER_MINUTE', 60);
const TRUST_PROXY_HOPS = envInt('TRUST_PROXY_HOPS', 1);
const DIST = path.join(__dirname, 'dist');

const api = createApiMiddleware({
  limiter: RATE_LIMIT_PER_MINUTE > 0 ? createRateLimiter({ limit: RATE_LIMIT_PER_MINUTE }) : undefined,
  clientKey: (req) => clientAddress(req, TRUST_PROXY_HOPS),
});

const assets = sirv(DIST, {
  etag: true,
  gzip: true,
  brotli: true,
  // Unknown path → index.html. The UI is a single page; deep links land on it.
  single: true,
  setHeaders(res, pathname) {
    // Vite emits content-hashed files under /assets/ — safe to pin forever.
    // Everything else (index.html) must revalidate or deploys go unseen.
    res.setHeader(
      'cache-control',
      pathname.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=0, must-revalidate'
    );
  },
});

const server = http.createServer((req, res) => {
  // Not /healthz: Google's frontend reserves that path on Cloud Run and 404s
  // it before the request reaches the container.
  if (req.url === '/health') {
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.end('ok');
    return;
  }
  api(req, res, () => assets(req, res)).catch((err) => {
    console.error('request failed:', err);
    if (!res.headersSent) res.statusCode = 500;
    res.end();
  });
});

server.listen(PORT, () => {
  console.log(`pumpfun-creator-fees listening on :${PORT}`);
});

// Cloud Run sends SIGTERM before reclaiming an instance; drain in-flight
// requests instead of dropping them.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
