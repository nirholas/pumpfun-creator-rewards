'use strict';
// X (Twitter) handle → numeric user id, which is what pump.fun's social
// vaults are keyed by. X has no keyless lookup API, so this scrapes the
// public profile page and falls back to Nitter mirrors, which embed the id.

const { fetchWithTimeout } = require('./upstream.js');

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const NITTER_INSTANCES = [
  'https://nitter.privacyredirect.com',
  'https://nitter.poast.org',
  'https://nitter.tiekoetter.com',
];

async function fetchHtml(url, headers, timeoutMs) {
  const res = await fetchWithTimeout(url, { headers }, { timeoutMs });
  if (!res.ok) {
    await res.body?.cancel();
    return null;
  }
  return res.text();
}

async function fromXProfile(username) {
  const html = await fetchHtml(
    `https://x.com/${encodeURIComponent(username)}`,
    {
      'User-Agent': BROWSER_UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Cache-Control': 'no-cache',
    },
    8000
  );
  return html?.match(/"id_str":"(\d+)"/)?.[1] ?? null;
}

async function fromNitter(base, username) {
  const html = await fetchHtml(
    `${base}/${encodeURIComponent(username)}`,
    { 'User-Agent': 'Mozilla/5.0', 'Accept': 'text/html' },
    4000
  );
  // Nitter links the profile's RSS and media by id: /i/user/12345
  return html?.match(/\/i\/user\/(\d+)/)?.[1] ?? null;
}

/**
 * Resolve an X handle (without the `@`) to its numeric id. Each source is
 * tried in turn; a source that fails or times out is skipped.
 *
 * @param {string} username
 * @returns {Promise<string|null>} null when no source could resolve it
 */
async function resolveXId(username) {
  const sources = [() => fromXProfile(username), ...NITTER_INSTANCES.map((base) => () => fromNitter(base, username))];
  for (const source of sources) {
    try {
      const id = await source();
      if (id) return id;
    } catch {
      // Unreachable or timed out: try the next source.
    }
  }
  return null;
}

module.exports = { resolveXId };
