'use strict';
// fetch() wrappers for the third-party services this API proxies. Every call
// is bounded by a timeout, and every failure becomes an UpstreamError (or a
// NotFoundError for a 404) whose message names the service but not the URL.

const { NotFoundError, UpstreamError } = require('./errors.js');

const DEFAULT_TIMEOUT_MS = 10_000;

function serviceName(url, name) {
  if (name) return name;
  try {
    return new URL(url).host;
  } catch {
    return 'upstream';
  }
}

/**
 * fetch() with a timeout. Network failures and timeouts become UpstreamErrors;
 * HTTP error statuses are returned for the caller to judge.
 *
 * @param {string} url
 * @param {RequestInit} [init]
 * @param {{ timeoutMs?: number, name?: string }} [options] `name` replaces the
 *   host in error messages and logs, for URLs that may embed credentials
 * @returns {Promise<Response>}
 */
async function fetchWithTimeout(url, init = {}, { timeoutMs = DEFAULT_TIMEOUT_MS, name } = {}) {
  const service = serviceName(url, name);
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (err?.name === 'TimeoutError') {
      throw new UpstreamError(504, `${service} timed out`, { cause: err });
    }
    throw new UpstreamError(502, `${service} is unreachable`, { cause: err });
  }
}

/**
 * Turn a non-2xx response into the matching error.
 *
 * @param {Response} res
 * @param {string} service
 * @param {string} where URL or label for the server log
 * @returns {Promise<never>}
 */
async function throwForStatus(res, service, where) {
  const body = await res.text().catch(() => '');
  const detail = `${res.status} from ${where}${body ? `: ${body.slice(0, 200)}` : ''}`;
  if (res.status === 404) throw new NotFoundError(`not found on ${service}`, { detail });
  if (res.status === 429) {
    const retryAfter = Number(res.headers.get('retry-after'));
    throw new UpstreamError(503, `${service} is rate-limiting requests, try again shortly`, {
      detail,
      retryAfter: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    });
  }
  throw new UpstreamError(502, `${service} returned HTTP ${res.status}`, { detail });
}

async function readJson(res, service, { allowEmpty }) {
  let text;
  try {
    text = await res.text();
  } catch (err) {
    if (err?.name === 'TimeoutError') throw new UpstreamError(504, `${service} timed out`, { cause: err });
    throw new UpstreamError(502, `${service} closed the connection`, { cause: err });
  }
  if (!text) {
    if (allowEmpty) return null;
    throw new UpstreamError(502, `${service} returned an empty response`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new UpstreamError(502, `${service} returned invalid JSON`, { cause: err, detail: text.slice(0, 200) });
  }
}

/**
 * GET a JSON document.
 *
 * @param {string} url
 * @param {object} [options]
 * @param {Record<string, string>} [options.headers]
 * @param {boolean} [options.allow404] resolve to null on 404 instead of throwing
 * @param {boolean} [options.allowEmpty] resolve to null on an empty body
 * @param {number} [options.timeoutMs]
 * @param {string} [options.name] service label for messages and logs
 * @returns {Promise<any>}
 */
async function getJson(url, { headers, allow404 = false, allowEmpty = false, timeoutMs, name } = {}) {
  const service = serviceName(url, name);
  const res = await fetchWithTimeout(url, { headers }, { timeoutMs, name });
  if (res.status === 404 && allow404) {
    await res.body?.cancel();
    return null;
  }
  if (!res.ok) await throwForStatus(res, service, name || url);
  return readJson(res, service, { allowEmpty });
}

/**
 * POST a JSON body and parse the JSON reply.
 *
 * @param {string} url
 * @param {unknown} body
 * @param {{ timeoutMs?: number, name?: string }} [options]
 * @returns {Promise<any>}
 */
async function postJson(url, body, { timeoutMs, name } = {}) {
  const service = serviceName(url, name);
  const res = await fetchWithTimeout(
    url,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    { timeoutMs, name }
  );
  if (!res.ok) await throwForStatus(res, service, name || url);
  return readJson(res, service, { allowEmpty: false });
}

module.exports = { DEFAULT_TIMEOUT_MS, fetchWithTimeout, getJson, postJson };
