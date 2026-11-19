'use strict';
const { fetchCoin, fetchTimelinePage } = require('../lib/pump.js');
const { InputError, NotFoundError } = require('../lib/errors.js');
const { isAddress, stringParam } = require('../lib/validate.js');
const { sendOk, sendError } = require('../lib/http.js');

module.exports = async function handler(req, res) {
  try {
    const q = stringParam(req.query, 'q');
    if (!isAddress(q)) throw new InputError('`q` must be a coin mint address');
    const cursor = stringParam(req.query, 'cursor', { optional: true });

    const [coin, timeline] = await Promise.all([fetchCoin(q), fetchTimelinePage(q, { cursor })]);
    if (!coin) throw new NotFoundError('coin not found');

    sendOk(
      res,
      {
        coin: {
          mint: coin.mint,
          name: coin.name,
          symbol: coin.symbol,
          image: coin.image_uri,
          description: coin.description,
          marketCapUsd: coin.usd_market_cap,
          athMarketCapUsd: coin.ath_market_cap,
          createdTimestamp: coin.created_timestamp,
          twitter: coin.twitter,
          website: coin.website,
          creator: coin.creator,
          complete: coin.complete,
        },
        items: timeline.items,
        pagination: timeline.pagination,
      },
      'public, s-maxage=30, stale-while-revalidate=120'
    );
  } catch (err) {
    sendError(res, err);
  }
};
