'use strict';
// A small in-process TTL cache for upstream reads.

/**
 * @param {{ maxEntries?: number, now?: () => number }} [options]
 */
function createCache({ maxEntries = 5000, now = Date.now } = {}) {
  const entries = new Map();

  function evict(t) {
    if (entries.size <= maxEntries) return;
    for (const [key, entry] of entries) if (entry.expires <= t) entries.delete(key);
    // Still over: drop the oldest insertions until back under the cap.
    for (const key of entries.keys()) {
      if (entries.size <= maxEntries) break;
      entries.delete(key);
    }
  }

  /**
   * Return the cached value for `key`, or run `fn` and cache its result for
   * `ttlMs`. Concurrent callers for the same key share one in-flight call, and
   * a rejected call is not cached, so the next caller retries.
   *
   * @template T
   * @param {string} key
   * @param {number} ttlMs
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  function get(key, ttlMs, fn) {
    const t = now();
    const hit = entries.get(key);
    if (hit && hit.expires > t) return hit.promise;

    const promise = Promise.resolve().then(fn);
    entries.delete(key);
    entries.set(key, { promise, expires: t + ttlMs });
    promise.catch(() => {
      if (entries.get(key)?.promise === promise) entries.delete(key);
    });
    evict(t);
    return promise;
  }

  return {
    get,
    get size() {
      return entries.size;
    },
  };
}

/**
 * Map `items` through async `fn` with at most `limit` calls in flight,
 * preserving order. Rejects with the first error.
 *
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

module.exports = { createCache, mapLimit };
