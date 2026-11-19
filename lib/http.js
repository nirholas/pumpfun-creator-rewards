'use strict';
// Response helpers shared by the api/*.js handlers.

const { ApiError } = require('./errors.js');

/**
 * Send a 200 JSON response with a cache policy.
 *
 * @param {import('node:http').ServerResponse & { status: Function, json: Function }} res
 * @param {unknown} body
 * @param {string} cacheControl
 */
function sendOk(res, body, cacheControl) {
  res.setHeader('cache-control', cacheControl);
  res.status(200).json(body);
}

/**
 * Send `{ error }` with the status the error carries. Errors that are not
 * ApiErrors are bugs: they are logged and answered with a generic 500 so no
 * internal detail reaches the client. Error responses are never cached.
 *
 * @param {import('node:http').ServerResponse & { status: Function, json: Function }} res
 * @param {unknown} err
 */
function sendError(res, err) {
  const known = err instanceof ApiError;
  const status = known ? err.status : 500;
  if (!known) {
    console.error('unexpected error:', err);
  } else if (status >= 500) {
    console.error(`${err.name} ${status}: ${err.message}${err.detail ? ` (${err.detail})` : ''}`);
  }

  res.setHeader('cache-control', 'no-store');
  if (known && err.retryAfter) res.setHeader('retry-after', String(Math.ceil(err.retryAfter)));
  res.status(status).json({ error: known ? err.message : 'internal error' });
}

module.exports = { sendOk, sendError };
