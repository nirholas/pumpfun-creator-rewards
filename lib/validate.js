'use strict';
// Input validation for query parameters and lookup identifiers. Anything that
// reaches an upstream URL is checked here first, so a value like `..` can
// never be used to walk an upstream path.

const { InputError } = require('./errors.js');

const MAX_PARAM_LENGTH = 512;

// A Solana address: 32 bytes in base58 is 32 to 44 characters.
const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const NUMERIC_ID_RE = /^\d{1,24}$/;

const USERNAME_RE = {
  // GitHub: alphanumerics and single inner hyphens, at most 39 characters.
  github: /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/,
  // X: letters, digits and underscores, at most 15 characters.
  x: /^[A-Za-z0-9_]{1,15}$/,
  // pump.fun: word characters, dots and hyphens, with at least one letter or
  // digit so the value can never be a `.` or `..` path segment.
  pump: /^(?=[^A-Za-z0-9]*[A-Za-z0-9])[A-Za-z0-9_.-]{1,64}$/,
};

/**
 * Read a single string query parameter.
 *
 * @param {Record<string, unknown> | undefined} query
 * @param {string} name
 * @param {{ optional?: boolean, maxLength?: number }} [options]
 * @returns {string | undefined} the trimmed value; undefined only when optional and absent
 * @throws {InputError} if missing (and required), repeated, or too long
 */
function stringParam(query, name, { optional = false, maxLength = MAX_PARAM_LENGTH } = {}) {
  const value = query?.[name];
  if (value === undefined || value === '') {
    if (optional) return undefined;
    throw new InputError(`missing query param \`${name}\``);
  }
  if (typeof value !== 'string') throw new InputError(`query param \`${name}\` must be given once`);
  const trimmed = value.trim();
  if (!trimmed) {
    if (optional) return undefined;
    throw new InputError(`missing query param \`${name}\``);
  }
  if (trimmed.length > maxLength) {
    throw new InputError(`query param \`${name}\` is longer than ${maxLength} characters`);
  }
  return trimmed;
}

/** @param {string} s */
function isAddress(s) {
  return ADDRESS_RE.test(s);
}

/** @param {string} s */
function isNumericId(s) {
  return NUMERIC_ID_RE.test(s);
}

/**
 * Whether `s` is a well-formed username on `platform` (github, x or pump).
 *
 * @param {'github' | 'x' | 'pump'} platform
 * @param {string} s
 */
function isUsername(platform, s) {
  return USERNAME_RE[platform].test(s);
}

module.exports = { MAX_PARAM_LENGTH, stringParam, isAddress, isNumericId, isUsername };
