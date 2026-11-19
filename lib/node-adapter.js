'use strict';
// Runs the api/*.js handlers on a plain Node http server.
//
// The handlers are written against the Vercel signature — `req.query`,
// `res.status(n).json(body)` — so this adapter supplies those two things on top
// of Node's IncomingMessage/ServerResponse. The production server (server.js)
// and the Vite dev server both mount this, so a route that works in dev works
// in prod.

const ROUTES = {
  '/api/fees': () => require('../api/fees.js'),
  '/api/earnings': () => require('../api/earnings.js'),
  '/api/timeline': () => require('../api/timeline.js'),
  '/api/xid': () => require('../api/xid.js'),
};

// Only the path and query are read, so parse against a fixed origin. Using the
// client's Host header here let a malformed one (`Host: a b`) throw and take
// the whole process down.
const URL_BASE = 'http://localhost';

function parseUrl(rawUrl) {
  try {
    return new URL(rawUrl || '/', URL_BASE);
  } catch {
    return null;
  }
}

function enhance(req, res, url) {
  req.query = Object.fromEntries(url.searchParams);

  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body) => {
    if (!res.headersSent) res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
    return res;
  };
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

/**
 * A connect-style middleware: handles /api/* and calls next() for anything
 * else (static assets in prod, the Vite pipeline in dev). It never rejects.
 *
 * @param {object} [options]
 * @param {Record<string, () => Function>} [options.routes] path → lazy handler loader
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: () => void) => Promise<void>}
 */
function createApiMiddleware({ routes = ROUTES } = {}) {
  return async (req, res, next) => {
    const url = parseUrl(req.url);
    if (!url) {
      sendJson(res, 400, { error: 'malformed request URL' });
      return;
    }

    const load = Object.hasOwn(routes, url.pathname) ? routes[url.pathname] : null;
    if (!load) {
      if (url.pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: `no such endpoint: ${url.pathname}` });
        return;
      }
      next();
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('allow', 'GET, HEAD');
      sendJson(res, 405, { error: `${req.method} not allowed on ${url.pathname}` });
      return;
    }

    enhance(req, res, url);
    try {
      await load()(req, res);
    } catch (err) {
      console.error(`unhandled error on ${url.pathname}:`, err);
      if (res.headersSent) {
        res.end();
        return;
      }
      sendJson(res, 500, { error: 'internal error' });
    }
  };
}

module.exports = { createApiMiddleware, ROUTES };
