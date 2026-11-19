'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { b58decPubkey } = require('../lib/solana.js');
const { fetchAllShares, fetchCoinEarnings, getEarningsBreakdown, getCreatorFees, resolveInput } = require('../lib/pump.js');
const { addr, json, installFetch, rpcAddress, rpcAccount } = require('./helpers.js');

const PFEE_PROGRAM = 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ';
const DAY = 86_400_000;
const recent = () => new Date(Date.now() - DAY).toISOString();
const OLD = '2020-01-01T00:00:00.000Z';

const notFound = () => new Response('', { status: 404 });
const page = (items, nextCursor) => json({ items, pagination: nextCursor ? { hasMore: true, nextCursor } : { hasMore: false } });
const distribution = (timestamp, recipients, tx = 'sig') => ({
  eventType: 'distribution',
  timestamp,
  tx,
  recipients: recipients.map(([address, amount]) => ({ address, amount })),
});
const cursorOf = (url) => new URL(url).searchParams.get('cursor');

test('fetchAllShares follows cursors to the end', async (t) => {
  const wallet = addr('shares-wallet');
  installFetch(t, [
    [/\/shares\?/, (url) => (cursorOf(url) === 'p2'
      ? page([{ mint: addr('m3') }])
      : page([{ mint: addr('m1') }, { mint: addr('m2') }], 'p2'))],
  ]);
  const { items, truncated } = await fetchAllShares(wallet);
  assert.deepEqual(items.map((s) => s.mint), [addr('m1'), addr('m2'), addr('m3')]);
  assert.equal(truncated, false);
});

test('fetchAllShares stops, flagged truncated, when "hasMore" comes without a new cursor', async (t) => {
  const { calls } = installFetch(t, [
    [/\/shares\?/, () => json({ items: [{ mint: addr('m1') }], pagination: { hasMore: true } })],
  ]);
  const { items, truncated } = await fetchAllShares(addr('w'));
  assert.equal(items.length, 1, 'the page is not refetched and duplicated');
  assert.equal(truncated, true);
  assert.equal(calls.length, 1);
});

test('fetchAllShares stops at the page ceiling and says so', async (t) => {
  let n = 0;
  installFetch(t, [[/\/shares\?/, () => page([{ mint: addr(`m${n}`) }], `c${++n}`)]]);
  const { items, truncated } = await fetchAllShares(addr('w'), { maxPages: 3 });
  assert.equal(items.length, 3);
  assert.equal(truncated, true);
});

test('fetchCoinEarnings sums this wallet\'s payouts exactly, beyond 2^53 lamports', async (t) => {
  const wallet = addr('earner');
  const other = addr('someone-else');
  const mint = addr('big-coin');
  installFetch(t, [
    [/\/timeline\?/, (url) => (cursorOf(url) === 'next'
      ? page([distribution('2026-02-01T00:00:00.000Z', [[wallet, '7']], 'tx2')])
      : page([
        distribution('2026-03-01T00:00:00.000Z', [[wallet, '9007199254740993'], [other, '5']], 'tx1'),
        { eventType: 'update', timestamp: '2026-01-15T00:00:00.000Z' },
        distribution('2026-01-01T00:00:00.000Z', [[wallet, '0']]),
      ], 'next'))],
  ]);

  const e = await fetchCoinEarnings(mint, wallet);
  assert.equal(e.lamports, 9007199254741000n);
  assert.equal(e.distributions, 2);
  assert.equal(e.firstAt, '2026-02-01T00:00:00.000Z');
  assert.equal(e.lastAt, '2026-03-01T00:00:00.000Z');
  assert.deepEqual(e.payouts.map((p) => p.tx), ['tx1', 'tx2']);
  assert.equal(e.truncated, false);
});

test('fetchCoinEarnings does not double-count a page served without a fresh cursor', async (t) => {
  const wallet = addr('earner-2');
  installFetch(t, [
    [/\/timeline\?/, () => json({ items: [distribution(OLD, [[wallet, '100']])], pagination: { hasMore: true, nextCursor: 'same' } })],
  ]);
  const e = await fetchCoinEarnings(addr('loop-coin'), wallet);
  assert.equal(e.lamports, 200n, 'the first and the "same"-cursor page, then stop');
  assert.equal(e.truncated, true);
});

test('fetchCoinEarnings treats a coin with no timeline as earning nothing', async (t) => {
  installFetch(t, [[/\/timeline\?/, notFound]]);
  const e = await fetchCoinEarnings(addr('no-timeline'), addr('w'));
  assert.equal(e.lamports, 0n);
  assert.equal(e.truncated, false);
});

test('fetchCoinEarnings rejects a malformed amount as an upstream error', async (t) => {
  const wallet = addr('earner-3');
  installFetch(t, [[/\/timeline\?/, () => page([distribution(OLD, [[wallet, '1.5']])])]]);
  await assert.rejects(fetchCoinEarnings(addr('bad-amount'), wallet), { name: 'UpstreamError', status: 502 });
});

function walletFixture(label) {
  const wallet = addr(`${label}-wallet`);
  const [a, b, c] = [addr(`${label}-a`), addr(`${label}-b`), addr(`${label}-c`)];
  const meta = { [a]: { name: 'Alpha', symbol: 'ALP' }, [b]: { name: 'Beta', symbol: 'BET' }, [c]: { name: 'Gamma', symbol: 'GAM' } };
  const routes = [
    [new RegExp(`coins-v2/${wallet}$`), notFound],
    [new RegExp(`users/${wallet}$`), notFound],
    [/coins-v2\//, (url) => json({ mint: url.split('/').pop(), ...meta[url.split('/').pop()], image_uri: 'https://img.test/x.png', usd_market_cap: 1000 })],
    [/\/totals$/, () => json({
      shareholderClaimed: { lamports: '10000000000', sol: '10', usd: '1000' },
      shareholderUnclaimed: { lamports: '500000000', sol: '0.5', usd: '50' },
      shareholderTotalEarned: { lamports: '10500000000', sol: '10.5', usd: '1050' },
      mintCount: 3,
    })],
    [/\/shares\?/, () => page([{ mint: c, bps: 10000 }, { mint: b, bps: 5000 }, { mint: a, bps: 2500, isAdmin: true }])],
    [new RegExp(`coins/${a}/timeline`), () => page([distribution(recent(), [[wallet, '9500000000']])])],
    [new RegExp(`coins/${b}/timeline`), () => page([distribution(OLD, [[wallet, '500000000']])])],
    [new RegExp(`coins/${c}/timeline`), () => page([])],
  ];
  return { wallet, a, b, c, routes };
}

test('getEarningsBreakdown ranks coins and reconciles against claimed', async (t) => {
  const { wallet, a, b, c, routes } = walletFixture('breakdown');
  installFetch(t, routes);

  const r = await getEarningsBreakdown(wallet);
  assert.equal(r.resolved.type, 'wallet');
  assert.equal(r.solPriceUsd, 100);
  assert.deepEqual(r.coins.map((x) => x.mint), [a, b, c]);

  const [top, second, silent] = r.coins;
  assert.deepEqual(top.earned, { lamports: '9500000000', sol: 9.5, usd: 950 });
  assert.equal(top.earnedLast30d.lamports, '9500000000');
  assert.equal(top.shareOfEarningsPct, 95);
  assert.equal(top.sharePct, 25);
  assert.equal(top.isAdmin, true);
  assert.equal(top.name, 'Alpha');
  assert.equal(top.earningsTruncated, false);
  assert.equal(second.earnedLast30d.lamports, '0');
  assert.equal(silent.earned.lamports, '0');
  assert.equal(silent.distributions, 0);

  assert.equal(r.insights.coinCount, 3);
  assert.equal(r.insights.earningCoinCount, 2);
  assert.equal(r.insights.silentCoinCount, 1);
  assert.equal(r.insights.truncatedCoinCount, 0);
  assert.equal(r.insights.coinsFor90Pct, 1);
  assert.equal(r.insights.topCoin.mint, a);
  assert.equal(r.insights.distributed.lamports, '10000000000');

  assert.equal(r.reconciliation.deltaSol, 0);
  assert.equal(r.reconciliation.deltaPct, 0);
  assert.equal(r.coinEarnings, null, 'only set for mint lookups');
});

test('getCreatorFees lists coins with metadata but no per-coin earnings', async (t) => {
  const { wallet, c, routes } = walletFixture('summary');
  installFetch(t, routes);

  const r = await getCreatorFees(wallet);
  assert.equal(r.coins.length, 3);
  assert.equal(r.coins[0].mint, c);
  assert.equal(r.coins[0].name, 'Gamma');
  assert.equal(r.coins[0].earned, undefined);
  assert.equal(r.coinsTruncated, false);
  assert.equal(r.totals.mintCount, 3);
});

test('a mint lookup resolves to its on-chain fee recipient', async (t) => {
  const mint = addr('mint-lookup');
  const creator = addr('mint-creator');
  const bondingCurve = addr('mint-bc');
  const config = addr('mint-config');
  const vault = addr('mint-vault');

  const bcData = Buffer.alloc(120);
  Buffer.from(b58decPubkey(config)).copy(bcData, 49);
  const configData = Buffer.alloc(80 + 36);
  configData.writeUInt32LE(1, 76);
  Buffer.from(b58decPubkey(vault)).copy(configData, 80);
  configData.writeUInt32LE(10000, 112);

  installFetch(t, [
    [new RegExp(`coins-v2/${mint}$`), () => json({ mint, name: 'Lookup', symbol: 'LKP', creator, bonding_curve: bondingCurve })],
    [(url, init) => rpcAddress(init) === bondingCurve, () => rpcAccount({ owner: 'x', lamports: 1, data: [bcData.toString('base64'), 'base64'] })],
    [(url, init) => rpcAddress(init) === config, () => rpcAccount({ owner: PFEE_PROGRAM, lamports: 1, data: [configData.toString('base64'), 'base64'] })],
  ]);

  const resolved = await resolveInput(mint);
  assert.equal(resolved.type, 'mint');
  assert.equal(resolved.wallet, vault);
  assert.equal(resolved.sharingConfigAddress, config);
  assert.deepEqual(resolved.onChainRecipients, [{ wallet: vault, bps: 10000, sharePct: 100 }]);
  assert.equal(resolved.coinMeta.name, 'Lookup');
});

test('a mint lookup falls back to the creator when the RPC is unavailable', async (t) => {
  const mint = addr('mint-fallback');
  const creator = addr('mint-fallback-creator');
  installFetch(t, [
    [/coins-v2\//, () => json({ mint, creator, bonding_curve: addr('bc2') })],
    [/solana\.com/, () => new Response('', { status: 503 })],
  ]);
  const resolved = await resolveInput(mint);
  assert.equal(resolved.wallet, creator);
  assert.equal(resolved.onChainRecipients, null);
});

test('a sharing config too short to hold its share list is ignored, not a crash', async (t) => {
  const mint = addr('short-config-mint');
  const creator = addr('short-config-creator');
  const bondingCurve = addr('short-config-bc');
  const config = addr('short-config');
  const bcData = Buffer.alloc(120);
  Buffer.from(b58decPubkey(config)).copy(bcData, 49);

  installFetch(t, [
    [/coins-v2\//, () => json({ mint, creator, bonding_curve: bondingCurve })],
    [(url, init) => rpcAddress(init) === bondingCurve, () => rpcAccount({ owner: 'x', lamports: 1, data: [bcData.toString('base64'), 'base64'] })],
    [(url, init) => rpcAddress(init) === config, () => rpcAccount({ owner: PFEE_PROGRAM, lamports: 1, data: [Buffer.alloc(40).toString('base64'), 'base64'] })],
  ]);
  const resolved = await resolveInput(mint);
  assert.equal(resolved.wallet, creator);
  assert.equal(resolved.onChainRecipients, null);
});
