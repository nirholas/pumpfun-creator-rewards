'use strict';
const { getCreatorFees } = require('../lib/pump.js');
const { InputError } = require('../lib/errors.js');
const { sendOk, sendError } = require('../lib/http.js');

module.exports = async function handler(req, res) {
  try {
    const q = req.query?.q;
    if (!q || typeof q !== 'string') throw new InputError('missing query param `q`');
    const data = await getCreatorFees(q);
    sendOk(res, data, 'public, s-maxage=15, stale-while-revalidate=60');
  } catch (err) {
    sendError(res, err);
  }
};
