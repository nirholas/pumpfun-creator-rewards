'use strict';
const { resolveXId } = require('../lib/xid.js');
const { InputError, NotFoundError } = require('../lib/errors.js');
const { isUsername, stringParam } = require('../lib/validate.js');
const { sendOk, sendError } = require('../lib/http.js');

module.exports = async function handler(req, res) {
  try {
    const username = stringParam(req.query, 'username').replace(/^@/, '');
    if (!isUsername('x', username)) throw new InputError(`"${username}" is not a valid X handle`);

    const id = await resolveXId(username);
    if (!id) throw new NotFoundError(`X user @${username} not found`);

    sendOk(res, { id, username }, 'public, s-maxage=3600');
  } catch (err) {
    sendError(res, err);
  }
};
