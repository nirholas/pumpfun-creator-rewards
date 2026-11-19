'use strict';
const { getCreatorFees } = require('../lib/pump.js');
const { stringParam } = require('../lib/validate.js');
const { sendOk, sendError } = require('../lib/http.js');

module.exports = async function handler(req, res) {
  try {
    const q = stringParam(req.query, 'q');
    const data = await getCreatorFees(q);
    sendOk(res, data, 'public, s-maxage=15, stale-while-revalidate=60');
  } catch (err) {
    sendError(res, err);
  }
};
