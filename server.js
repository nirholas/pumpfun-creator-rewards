'use strict';
// Production server: static UI from dist/ + the /api/* handlers.
// One container, no CDN in front, so it also owns the cache headers.

const http = require('node:http');
const path = require('node:path');
const sirv = require('sirv');
const { createApiMiddleware } = require('./lib/node-adapter.js');
const { createRateLimiter, clientAddress } = require('./lib/rate-limit.js');

// The UI renders pump.fun data (names, image URLs) into the page, so lock the
// page down: scripts from this origin only, no plugins, no framing. Inline
// style attributes are used throughout the UI, hence 'unsafe-inline' for
// styles. Images are coin and profile pictures hosted anywhere over https.
const SECURITY_HEADERS = {
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https: data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
};

// A non-negative integer from the environment, or `fallback` when unset.
// Anything else stops startup rather than running with a silent default.
function envInt(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be a non-negative integer, got ${JSON.stringify(raw)}`);
  return Number(raw);
}

/**
 * Build the HTTP server (not yet listening).
 *
 * @param {object} [options]
 * @param {string} [options.dist] directory of built UI assets
 * @param {number} [options.rateLimitPerMinute] /api requests per client per minute; 0 disables
 * @param {number} [options.trustProxyHops] proxies that append to X-Forwarded-For
 * @returns {import('node:http').Server}
 */
function createAppServer({ dist = path.join(__dirname, 'dist'), rateLimitPerMinute = 60, trustProxyHops = 1 } = {}) {
  const api = createApiMiddleware({
    limiter: rateLimitPerMinute > 0 ? createRateLimiter({ limit: rateLimitPerMinute }) : undefined,
    clientKey: (req) => clientAddress(req, trustProxyHops),
  });

  const assets = sirv(dist, {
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

  return http.createServer((req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);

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
}

// Cloud Run sends SIGTERM and allows 10 seconds before SIGKILL. Stop
// accepting connections, close idle keep-alive sockets (server.close alone
// waits for them), let in-flight requests finish, and exit before the
// deadline either way.
const DRAIN_TIMEOUT_MS = 9_000;

function handleShutdown(server) {
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, draining connections`);
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => {
      console.error(`connections still open after ${DRAIN_TIMEOUT_MS}ms, exiting`);
      process.exit(1);
    }, DRAIN_TIMEOUT_MS).unref();
  };
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => shutdown(signal));
}

if (require.main === module) {
  const port = envInt(process.env, 'PORT', 8080);
  const server = createAppServer({
    rateLimitPerMinute: envInt(process.env, 'RATE_LIMIT_PER_MINUTE', 60),
    trustProxyHops: envInt(process.env, 'TRUST_PROXY_HOPS', 1),
  });
  server.listen(port, () => {
    console.log(`pumpfun-creator-fees listening on :${port}`);
  });
  handleShutdown(server);
}

module.exports = { createAppServer, envInt, SECURITY_HEADERS };
