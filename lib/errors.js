'use strict';
// Errors that carry the HTTP status an API response should use. Their
// `message` is safe to show a client; anything sensitive (upstream URLs,
// response bodies) goes in `detail`, which is logged and never sent.

class ApiError extends Error {
  /**
   * @param {number} status HTTP status for the response
   * @param {string} message client-safe description
   * @param {{ detail?: string, cause?: unknown, retryAfter?: number }} [options]
   */
  constructor(status, message, { detail, cause, retryAfter } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = new.target.name;
    this.status = status;
    if (detail !== undefined) this.detail = detail;
    if (retryAfter !== undefined) this.retryAfter = retryAfter;
  }
}

/** The request itself is wrong: missing or malformed input. */
class InputError extends ApiError {
  constructor(message, options) {
    super(400, message, options);
  }
}

/** The input is well-formed but resolves to nothing. */
class NotFoundError extends ApiError {
  constructor(message, options) {
    super(404, message, options);
  }
}

/**
 * An upstream service failed: 502 for a bad response, 503 when it is
 * rate-limiting us, 504 when it timed out.
 */
class UpstreamError extends ApiError {}

module.exports = { ApiError, InputError, NotFoundError, UpstreamError };
