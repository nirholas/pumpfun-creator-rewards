'use strict';
// Per-client request limiting. One /api/earnings call can fan out to a hundred
// or more pump.fun requests, so an unthrottled client could get this service's
// egress IP rate-limited by pump.fun for everyone.
//
// Counts live in process memory: with several instances the effective limit is
// per instance, which is enough to stop one client from hammering upstream.

/**
 * Fixed-window counter keyed by client.
 *
 * @param {{ limit: number, windowMs?: number, maxKeys?: number, now?: () => number }} options
 */
function createRateLimiter({ limit, windowMs = 60_000, maxKeys = 10_000, now = Date.now }) {
  const windows = new Map();

  function sweep(t) {
    for (const [key, w] of windows) if (w.resetAt <= t) windows.delete(key);
    // Every window still open: drop the oldest rather than grow without bound.
    for (const key of windows.keys()) {
      if (windows.size < maxKeys) break;
      windows.delete(key);
    }
  }

  /**
   * Count one request from `key`.
   *
   * @param {string} key
   * @returns {{ allowed: boolean, limit: number, remaining: number, resetSeconds: number }}
   */
  function hit(key) {
    const t = now();
    let w = windows.get(key);
    if (!w || w.resetAt <= t) {
      if (!w && windows.size >= maxKeys) sweep(t);
      w = { count: 0, resetAt: t + windowMs };
      windows.delete(key);
      windows.set(key, w);
    }
    w.count++;
    return {
      allowed: w.count <= limit,
      limit,
      remaining: Math.max(0, limit - w.count),
      resetSeconds: Math.max(1, Math.ceil((w.resetAt - t) / 1000)),
    };
  }

  return { hit };
}

/**
 * The client address for rate limiting.
 *
 * Behind `trustedHops` proxies that each append to X-Forwarded-For (Cloud Run
 * is one), the client is the entry that many places from the right; anything
 * further left was supplied by the client and can be forged. With 0 hops the
 * header is ignored and the socket address is used.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {number} trustedHops
 * @returns {string}
 */
function clientAddress(req, trustedHops) {
  if (trustedHops > 0) {
    const header = req.headers['x-forwarded-for'];
    const raw = Array.isArray(header) ? header.join(',') : header;
    if (raw) {
      const hops = raw.split(',').map((s) => s.trim()).filter(Boolean);
      // Fewer entries than hops means even the leftmost came from a trusted proxy.
      const entry = hops[Math.max(0, hops.length - trustedHops)];
      if (entry) return entry;
    }
  }
  return req.socket?.remoteAddress || 'unknown';
}

module.exports = { createRateLimiter, clientAddress };
