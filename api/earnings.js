'use strict';
const { getEarningsBreakdown } = require('../lib/pump.js');
const { InputError } = require('../lib/errors.js');
const { sendOk, sendError } = require('../lib/http.js');

module.exports = async function handler(req, res) {
  try {
    const q = req.query?.q;
    if (!q || typeof q !== 'string') throw new InputError('missing query param `q`');
    const data = await getEarningsBreakdown(q);
    // Heavier than /api/fees (one timeline walk per coin) and the underlying
    // distributions are append-only, so it caches harder.
    sendOk(res, data, 'public, s-maxage=60, stale-while-revalidate=300');
  } catch (err) {
    sendError(res, err);
  }
};
