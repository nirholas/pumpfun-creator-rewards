'use strict';
// Pump.fun resolver + creator-fee fetcher.
const { b58enc, findProgramAddress } = require('./solana.js');
const { InputError, NotFoundError, UpstreamError } = require('./errors.js');
const upstream = require('./upstream.js');
const { isAddress, isNumericId, isUsername, MAX_PARAM_LENGTH } = require('./validate.js');
const { createCache, mapLimit } = require('./cache.js');
const { resolveXId } = require('./xid.js');

const FRONTEND = 'https://frontend-api-v3.pump.fun';
const SWAP_API = 'https://swap-api.pump.fun';
// The public endpoint is heavily rate-limited; SOLANA_RPC_URL points at a
// private one. Such URLs often embed an API key, so RPC errors and logs use
// the label "Solana RPC", never the URL.
const SOLANA_RPC = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';

// pfee program — social vault PDA seeds: ["social-fee-pda", numeric_id_str, [platform_byte]]
// The platform byte is pfee's platform enum; PREFIXES below decides which of
// these a lookup can name.
const PFEE_PROGRAM = 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ';
const PLATFORM = { pump: 0, x: 1, github: 2, google: 3, discord: 4, reddit: 5, tiktok: 6, youtube: 7, twitch: 8, linkedin: 9, facebook: 10, instagram: 11, snapchat: 12, telegram: 13 };

// Bonding-curve account: sharing-config PDA at byte 49.
// Sharing-config: disc(8) + ?(32) + admin(32) + flags(4) + vec_len(4) + shares(n×36)
const BC_CONFIG_OFFSET = 49;
const CONFIG_VEC_LEN_OFFSET = 76;
const CONFIG_SHARES_OFFSET = 80;
const CONFIG_SHARE_SIZE = 36;

const HEADERS = {
  'User-Agent': 'pumpfun-creator-fees/0.1',
  'Accept': 'application/json',
  'Origin': 'https://pump.fun',
  'Referer': 'https://pump.fun/',
};

/**
 * The pfee social-fee vault for a platform account.
 *
 * @param {number} platformId PLATFORM enum value
 * @param {string|number} userId the platform's numeric user id
 * @returns {string} base58 vault address
 */
function socialVaultAddress(platformId, userId) {
  return findProgramAddress(
    [Buffer.from('social-fee-pda'), Buffer.from(String(userId)), Buffer.from([platformId])],
    PFEE_PROGRAM
  ).address;
}

// ── HTTP helpers ──────────────────────────────────────────────────────────────

function getJson(url, options = {}) {
  return upstream.getJson(url, { headers: HEADERS, ...options });
}

// ── Concurrency + cache ───────────────────────────────────────────────────────
// A breakdown for a 53-coin creator fans out to ~110 upstream calls. Cap the
// concurrency so pump.fun doesn't rate-limit us, and cache the per-coin reads:
// a coin's timeline and metadata barely move, and the same coins recur across
// lookups of the same creator.

const cache = createCache();

// Walk a cursor-paginated swap-api list, handing each page to `onPage`.
// `truncated` is true when the walk stopped before the end: the page ceiling,
// or a page that claims more without a new cursor (following it would refetch
// the same page and double-count it).
async function walkPages(baseUrl, { maxPages, allow404 = false }, onPage) {
  const seen = new Set();
  let cursor = null;
  for (let page = 0; page < maxPages; page++) {
    const url = new URL(baseUrl);
    url.searchParams.set('limit', '100');
    if (cursor) url.searchParams.set('cursor', cursor);

    const res = await getJson(url.toString(), { allow404, allowEmpty: allow404 });
    if (!res) return { truncated: false };
    onPage(res);

    if (!res.pagination?.hasMore) return { truncated: false };
    cursor = res.pagination.nextCursor;
    if (!cursor || seen.has(cursor)) return { truncated: true };
    seen.add(cursor);
  }
  return { truncated: true };
}

// Upstream lamport amounts are integer strings. Anything else is an upstream
// format change, reported as such rather than crashing on BigInt().
function toLamports(value) {
  if (typeof value === 'bigint') return value;
  if (value == null || value === '') return 0n;
  const text = String(value);
  if (!/^-?\d+$/.test(text)) {
    throw new UpstreamError(502, 'upstream returned a malformed lamport amount', { detail: text.slice(0, 50) });
  }
  return BigInt(text);
}

/**
 * Read an account over Solana JSON-RPC.
 *
 * @param {string} address
 * @returns {Promise<{ owner: string, lamports: number, data: Buffer } | null>} null if the account does not exist
 * @throws {UpstreamError} if the RPC call fails, including a JSON-RPC error reply
 */
async function solanaGetAccount(address) {
  const reply = await upstream.postJson(
    SOLANA_RPC,
    { jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [address, { encoding: 'base64' }] },
    { name: 'Solana RPC' }
  );
  if (reply?.error) {
    throw new UpstreamError(502, 'Solana RPC returned an error', { detail: JSON.stringify(reply.error).slice(0, 200) });
  }
  const value = reply?.result?.value;
  if (!value) return null;
  return { owner: value.owner, lamports: value.lamports, data: Buffer.from(value.data[0], 'base64') };
}

// ── Platform ID resolvers ─────────────────────────────────────────────────────

/**
 * GitHub login → numeric user id.
 *
 * @param {string} username
 * @returns {Promise<string|null>} null if GitHub has no such user
 * @throws {UpstreamError} if GitHub fails or rate-limits the lookup
 */
async function resolveGitHubId(username) {
  const user = await upstream.getJson(`https://api.github.com/users/${encodeURIComponent(username)}`, {
    headers: { 'User-Agent': 'pumpfun-creator-fees/0.1', 'Accept': 'application/vnd.github+json' },
    allow404: true,
    name: 'GitHub',
  });
  return user?.id ? String(user.id) : null;
}

// ── Input parsing ─────────────────────────────────────────────────────────────

const PREFIXES = new Map([
  ['github', 'github'], ['gh', 'github'],
  ['x', 'x'], ['twitter', 'x'],
  ['tiktok', 'tiktok'], ['tt', 'tiktok'],
  ['discord', 'discord'],
  ['reddit', 'reddit'],
  ['youtube', 'youtube'], ['yt', 'youtube'],
  ['twitch', 'twitch'],
  ['pump', 'pump'],
]);

/**
 * Split `platform:username` (e.g. `gh:octocat`, `x:@jack`).
 *
 * @param {string} q
 * @returns {{ platform: string, username: string } | null} null if q has no known prefix
 */
function parsePlatformPrefix(q) {
  const m = q.match(/^([a-z]+):(.+)$/i);
  const platform = m && PREFIXES.get(m[1].toLowerCase());
  if (!platform) return null;
  return { platform, username: m[2].trim().replace(/^@/, '') };
}

// ── Pump.fun API ──────────────────────────────────────────────────────────────

/**
 * A coin's pump.fun metadata.
 *
 * @param {string} mint
 * @returns {Promise<object|null>} null if pump.fun has no such coin
 */
async function fetchCoin(mint) {
  return getJson(`${FRONTEND}/coins-v2/${encodeURIComponent(mint)}`, { allow404: true, allowEmpty: true });
}

/**
 * One page of a coin's event timeline (creation, fee-sharing changes,
 * distributions), newest first.
 *
 * @param {string} mint
 * @param {{ cursor?: string, limit?: number }} [options]
 * @returns {Promise<{ items: object[], pagination: { hasMore: boolean, nextCursor?: string } }>}
 */
async function fetchTimelinePage(mint, { cursor, limit = 50 } = {}) {
  const url = new URL(`${SWAP_API}/v1/coins/${encodeURIComponent(mint)}/timeline`);
  url.searchParams.set('limit', String(limit));
  if (cursor) url.searchParams.set('cursor', cursor);
  const res = await getJson(url.toString(), { allow404: true, allowEmpty: true });
  return { items: res?.items ?? [], pagination: res?.pagination ?? { hasMore: false } };
}

async function fetchUserByUsernameOrAddress(value) {
  return getJson(`${FRONTEND}/users/${encodeURIComponent(value)}`, { allow404: true, allowEmpty: true });
}

// Wallet-level lifetime totals: claimed, unclaimed, total earned.
//
// This endpoint accepts a `mint` query param, but IGNORES it — filtering by
// mint returns byte-identical numbers to the unfiltered call (verified against
// several mints, including ones the wallet has no share in). So there is no
// such thing as "totals for one coin" from this API. Per-coin earnings come
// from the distribution timeline instead: see fetchCoinEarnings.
async function fetchTotals(wallet) {
  return getJson(`${SWAP_API}/v1/fee-sharing/account/${encodeURIComponent(wallet)}/totals`);
}

/**
 * Every coin sharing fees with this wallet. The API pages at 100; a creator
 * with 53 coins used to silently show only the first 20.
 *
 * @param {string} wallet
 * @param {{ maxPages?: number }} [options]
 * @returns {Promise<{ items: object[], truncated: boolean }>} `truncated` when
 *   the list could not be read to the end
 */
async function fetchAllShares(wallet, { maxPages = 20 } = {}) {
  const items = [];
  const { truncated } = await walkPages(
    `${SWAP_API}/v1/fee-sharing/account/${encodeURIComponent(wallet)}/shares`,
    { maxPages },
    (res) => items.push(...(res.items || []))
  );
  return { items, truncated };
}

/**
 * How much THIS wallet actually earned from ONE coin.
 *
 * The coin's timeline carries `distribution` events, each listing the exact
 * lamports paid to each recipient. Summing the entries addressed to `wallet` is
 * the only per-coin earnings figure pump.fun exposes, and it reconciles with
 * the wallet's lifetime `shareholderClaimed` to within ~0.0004%.
 *
 * @param {string} mint
 * @param {string} wallet
 * @param {{ maxPages?: number }} [options]
 * @returns {Promise<{ mint: string, lamports: bigint, distributions: number,
 *   firstAt: string|null, lastAt: string|null,
 *   payouts: Array<{ at: string, lamports: string, tx: string|null }>,
 *   truncated: boolean }>} `truncated` when the timeline was not read to the end
 */
async function fetchCoinEarnings(mint, wallet, { maxPages = 30 } = {}) {
  let lamports = 0n;
  let distributions = 0;
  let firstAt = null;
  let lastAt = null;
  const payouts = [];

  const { truncated } = await walkPages(
    `${SWAP_API}/v1/coins/${encodeURIComponent(mint)}/timeline`,
    { maxPages, allow404: true },
    (res) => {
      for (const ev of res.items || []) {
        if (ev.eventType !== 'distribution') continue;
        for (const r of ev.recipients || []) {
          if (r.address !== wallet) continue;
          const amount = toLamports(r.amount);
          if (amount <= 0n) continue;

          lamports += amount;
          distributions++;
          payouts.push({ at: ev.timestamp, lamports: amount.toString(), tx: ev.tx || null });
          if (!firstAt || ev.timestamp < firstAt) firstAt = ev.timestamp;
          if (!lastAt || ev.timestamp > lastAt) lastAt = ev.timestamp;
        }
      }
    }
  );

  return { mint, lamports, distributions, firstAt, lastAt, payouts, truncated };
}

// ── On-chain sharing-config resolution ───────────────────────────────────────

async function fetchOnChainRecipients(bondingCurve) {
  if (!bondingCurve) return null;
  const bcAccount = await solanaGetAccount(bondingCurve).catch(() => null);
  if (!bcAccount || bcAccount.data.length < BC_CONFIG_OFFSET + 32) return null;
  const configAddress = b58enc(bcAccount.data.slice(BC_CONFIG_OFFSET, BC_CONFIG_OFFSET + 32));
  if (!isAddress(configAddress)) return null;
  const configAccount = await solanaGetAccount(configAddress).catch(() => null);
  if (!configAccount || configAccount.owner !== PFEE_PROGRAM) return null;
  const raw = configAccount.data;
  if (raw.length < CONFIG_SHARES_OFFSET) return null;
  const vecLen = raw.readUInt32LE(CONFIG_VEC_LEN_OFFSET);
  if (vecLen === 0 || vecLen > 50) return null;
  const recipients = [];
  for (let i = 0; i < vecLen; i++) {
    const off = CONFIG_SHARES_OFFSET + i * CONFIG_SHARE_SIZE;
    if (off + CONFIG_SHARE_SIZE > raw.length) break;
    const pubkey = b58enc(raw.slice(off, off + 32));
    const bps = raw.readUInt32LE(off + 32);
    if (isAddress(pubkey) && bps > 0) recipients.push({ wallet: pubkey, bps, sharePct: bps / 100 });
  }
  return recipients.length ? { configAddress, recipients } : null;
}

// ── Social vault resolution ───────────────────────────────────────────────────

async function resolveSocialVault(platform, username) {
  const platformId = PLATFORM[platform];
  if (platformId === undefined) throw new InputError(`unsupported platform: ${platform}`);

  if (platform === 'pump') {
    if (!isUsername('pump', username)) throw new InputError(`"${username}" is not a valid pump.fun username`);
    const user = await fetchUserByUsernameOrAddress(username);
    if (!user?.address) throw new NotFoundError(`pump.fun username "${username}" not found`);
    return { type: 'username', wallet: user.address, username: user.username || username, platform: 'pump', userMeta: user };
  }

  let numericId;
  if (platform === 'github') {
    if (!isUsername('github', username)) throw new InputError(`"${username}" is not a valid GitHub username`);
    numericId = await resolveGitHubId(username);
    if (!numericId) throw new NotFoundError(`GitHub user "${username}" not found`);
  } else if (platform === 'x') {
    if (isNumericId(username)) {
      numericId = username;
    } else if (!isUsername('x', username)) {
      throw new InputError(`"${username}" is not a valid X handle or numeric user ID`);
    } else {
      numericId = await resolveXId(username);
      if (!numericId) throw new NotFoundError(`X user "@${username}" not found or profile is private.`);
    }
  } else if (isNumericId(username)) {
    numericId = username;
  } else {
    throw new InputError(`For ${platform}, provide the numeric user ID (e.g. ${platform}:12345678) — username lookup isn't available for this platform yet.`);
  }

  const vaultAddress = socialVaultAddress(platformId, numericId);
  const account = await solanaGetAccount(vaultAddress);
  if (!account || account.owner !== PFEE_PROGRAM) {
    throw new NotFoundError(`No pump.fun creator vault found for ${platform} user "${username}". They may not have linked their ${platform} account on pump.fun yet.`);
  }

  return { type: 'social', wallet: vaultAddress, platform, username, numericId };
}

// ── Input resolution ──────────────────────────────────────────────────────────

/**
 * Work out which wallet a lookup refers to.
 *
 * Accepts `platform:username` (see parsePlatformPrefix), a coin mint, a wallet
 * address, or a pump.fun username; a bare name that pump.fun does not know is
 * then tried as a GitHub login.
 *
 * @param {string} raw
 * @returns {Promise<object>} resolution with at least `type` and `wallet`
 * @throws {InputError} for malformed input
 * @throws {NotFoundError} when nothing matches
 */
async function resolveInput(raw) {
  const q = String(raw ?? '').trim().replace(/^@/, '');
  if (!q) throw new InputError('empty input');
  if (q.length > MAX_PARAM_LENGTH) throw new InputError(`input is longer than ${MAX_PARAM_LENGTH} characters`);

  const prefixed = parsePlatformPrefix(q);
  if (prefixed) return resolveSocialVault(prefixed.platform, prefixed.username);

  if (isAddress(q)) {
    const coin = await fetchCoin(q);
    if (coin && coin.creator) {
      const onChain = await fetchOnChainRecipients(coin.bonding_curve).catch(() => null);
      return {
        type: 'mint',
        wallet: onChain?.recipients?.[0]?.wallet ?? coin.creator,
        mint: q,
        coinMeta: coinMetaFrom(coin),
        onChainRecipients: onChain?.recipients || null,
        sharingConfigAddress: onChain?.configAddress || null,
      };
    }
    const user = await fetchUserByUsernameOrAddress(q);
    return { type: 'wallet', wallet: q, username: user?.username || null, userMeta: user || null };
  }

  if (!isUsername('pump', q)) {
    throw new InputError(`"${q}" is not a coin mint, wallet address or username`);
  }

  const user = await fetchUserByUsernameOrAddress(q);
  if (user?.address) return { type: 'username', wallet: user.address, username: user.username || q, userMeta: user };

  if (isUsername('github', q)) {
    const ghResult = await resolveSocialVault('github', q).catch(() => null);
    if (ghResult) return ghResult;
  }

  throw new NotFoundError(`"${q}" not found. Try: github:username · x:numeric_id · tiktok:numeric_id · coin mint · wallet address · pump.fun username`);
}

function coinMetaFrom(coin) {
  return { mint: coin.mint, name: coin.name, symbol: coin.symbol, image: coin.image_uri || null, marketCapUsd: coin.usd_market_cap ?? null, creator: coin.creator, createdTimestamp: coin.created_timestamp ?? null, twitter: coin.twitter || null, website: coin.website || null };
}

// ── Top-level entry ───────────────────────────────────────────────────────────

// The resolved wallet is interpolated into upstream URLs, and part of it can
// come from upstream data (a pump.fun profile, a coin's creator). Refuse to
// build URLs from anything that is not an address.
async function resolveWallet(query) {
  const resolved = await resolveInput(query);
  if (!isAddress(String(resolved.wallet))) {
    throw new UpstreamError(502, 'upstream returned an invalid wallet address', { detail: String(resolved.wallet).slice(0, 100) });
  }
  return resolved;
}

// Same for the coins a wallet shares fees with: each mint becomes a path segment.
function validShares(items) {
  return items.filter((s) => typeof s?.mint === 'string' && isAddress(s.mint));
}

function resolvedPayload(resolved) {
  return {
    type: resolved.type,
    wallet: resolved.wallet,
    mint: resolved.mint || null,
    platform: resolved.platform || null,
    username: resolved.username || null,
    numericId: resolved.numericId || null,
    coinMeta: resolved.coinMeta || null,
    sharingConfigAddress: resolved.sharingConfigAddress || null,
    onChainRecipients: resolved.onChainRecipients || null,
    profile: resolved.userMeta
      ? {
          username: resolved.userMeta.username || null,
          bio: resolved.userMeta.bio || null,
          profileImage: resolved.userMeta.profile_image || null,
          followers: resolved.userMeta.followers ?? null,
        }
      : null,
  };
}

// The API reports every total in both SOL and USD, so the SOL price it used is
// recoverable by division. No price oracle, no hardcoded number, and the USD we
// derive for a coin is consistent with the USD it reports for the wallet.
function deriveSolPriceUsd(totals) {
  for (const key of ['shareholderTotalEarned', 'shareholderClaimed', 'shareholderUnclaimed']) {
    const sol = Number(totals?.[key]?.sol);
    const usd = Number(totals?.[key]?.usd);
    if (sol > 0 && usd > 0) return usd / sol;
  }
  return null;
}

/**
 * An amount as exact lamports plus SOL and USD convenience numbers.
 *
 * @param {bigint} lamports
 * @param {number|null} solPriceUsd
 * @returns {{ lamports: string, sol: number, usd: number|null }}
 */
function money(lamports, solPriceUsd) {
  const sol = Number(lamports) / 1e9;
  return {
    lamports: lamports.toString(),
    sol,
    usd: solPriceUsd == null ? null : sol * solPriceUsd,
  };
}

// Summary view: who the input resolves to, their lifetime totals, and every
// coin sharing fees with them. Fast — no per-coin timeline walk.
async function getCreatorFees(query) {
  const resolved = await resolveWallet(query);
  const { wallet } = resolved;

  const [totals, shares] = await Promise.all([fetchTotals(wallet), fetchAllShares(wallet)]);

  const items = validShares(shares.items);
  const metas = await mapLimit(items, 8, (s) =>
    cache.get(`coin:${s.mint}`, 120_000, () => fetchCoin(s.mint)).catch(() => null)
  );

  const coins = items.map((s, i) => {
    const meta = metas[i];
    return {
      mint: s.mint,
      bps: s.bps,
      sharePct: typeof s.bps === 'number' ? s.bps / 100 : null,
      isAdmin: !!s.isAdmin,
      name: meta?.name || null,
      symbol: meta?.symbol || null,
      image: meta?.image_uri || null,
      marketCapUsd: meta?.usd_market_cap ?? null,
      createdTimestamp: meta?.created_timestamp ?? null,
    };
  });

  return {
    query: String(query),
    resolved: resolvedPayload(resolved),
    totals,
    solPriceUsd: deriveSolPriceUsd(totals),
    coins,
    coinsTruncated: shares.truncated,
    fetchedAt: new Date().toISOString(),
  };
}

// Intelligence view: what each individual coin actually paid this wallet.
//
// Per-coin figures are DISTRIBUTED (i.e. paid out) amounts, summed from each
// coin's distribution events. Unclaimed fees are only reported at the wallet
// level by pump.fun — there is no per-coin unclaimed figure to be had — so the
// per-coin numbers here reconcile against `shareholderClaimed`, not
// `shareholderTotalEarned`. `reconciliation` reports that delta rather than
// hiding it.
async function getEarningsBreakdown(query) {
  const resolved = await resolveWallet(query);
  const { wallet } = resolved;

  const [totals, shares] = await Promise.all([fetchTotals(wallet), fetchAllShares(wallet)]);
  const solPriceUsd = deriveSolPriceUsd(totals);
  const items = validShares(shares.items);

  const [earnings, metas] = await Promise.all([
    mapLimit(items, 8, (s) =>
      cache.get(`earn:${s.mint}:${wallet}`, 60_000, () => fetchCoinEarnings(s.mint, wallet))
    ),
    mapLimit(items, 8, (s) => cache.get(`coin:${s.mint}`, 120_000, () => fetchCoin(s.mint)).catch(() => null)),
  ]);

  const distributedLamports = earnings.reduce((sum, e) => sum + e.lamports, 0n);
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000).toISOString();

  const coins = items.map((s, i) => {
    const e = earnings[i];
    const meta = metas[i];
    const last30 = e.payouts.reduce((sum, p) => (p.at >= thirtyDaysAgo ? sum + BigInt(p.lamports) : sum), 0n);

    return {
      mint: s.mint,
      bps: s.bps,
      sharePct: typeof s.bps === 'number' ? s.bps / 100 : null,
      isAdmin: !!s.isAdmin,
      name: meta?.name || null,
      symbol: meta?.symbol || null,
      image: meta?.image_uri || null,
      marketCapUsd: meta?.usd_market_cap ?? null,
      createdTimestamp: meta?.created_timestamp ?? null,

      earned: money(e.lamports, solPriceUsd),
      earnedLast30d: money(last30, solPriceUsd),
      // What fraction of everything this wallet was ever paid came from this coin.
      shareOfEarningsPct:
        distributedLamports > 0n ? (Number(e.lamports) / Number(distributedLamports)) * 100 : 0,
      distributions: e.distributions,
      firstEarnedAt: e.firstAt,
      lastEarnedAt: e.lastAt,
      // The timeline hit the page ceiling, so `earned` may be an undercount.
      earningsTruncated: e.truncated,
    };
  });

  coins.sort((a, b) => Number(BigInt(b.earned.lamports) - BigInt(a.earned.lamports)));

  const earners = coins.filter((c) => BigInt(c.earned.lamports) > 0n);
  const last30dLamports = coins.reduce((sum, c) => sum + BigInt(c.earnedLast30d.lamports), 0n);
  const lastEarnedAt = coins.reduce((max, c) => (c.lastEarnedAt > max ? c.lastEarnedAt : max), '');
  const claimedLamports = toLamports(totals?.shareholderClaimed?.lamports);

  const insights = {
    coinCount: coins.length,
    earningCoinCount: earners.length,
    // Coins that share fees but have never paid out a lamport.
    silentCoinCount: coins.length - earners.length,
    // Coins whose timeline could not be read to the end (see earningsTruncated).
    truncatedCoinCount: coins.filter((c) => c.earningsTruncated).length,
    distributed: money(distributedLamports, solPriceUsd),
    unclaimed: totals?.shareholderUnclaimed || null,
    last30d: money(last30dLamports, solPriceUsd),
    lastEarnedAt: lastEarnedAt || null,
    topCoin: earners[0]
      ? { mint: earners[0].mint, name: earners[0].name, symbol: earners[0].symbol, earned: earners[0].earned }
      : null,
    // Concentration: how much of the creator's income rides on one coin.
    topCoinSharePct: earners[0]?.shareOfEarningsPct ?? 0,
    // Coins needed to account for 90% of all earnings.
    coinsFor90Pct: (() => {
      if (!distributedLamports) return 0;
      let acc = 0;
      let n = 0;
      for (const c of earners) {
        acc += c.shareOfEarningsPct;
        n++;
        if (acc >= 90) break;
      }
      return n;
    })(),
  };

  // Summed distributions should equal what the API says was claimed. Publish the
  // delta so a drift (paging gap, upstream change) is visible instead of silent.
  const deltaLamports = distributedLamports - claimedLamports;
  const reconciliation = {
    summedDistributions: money(distributedLamports, solPriceUsd),
    apiClaimed: totals?.shareholderClaimed || null,
    deltaSol: Number(deltaLamports) / 1e9,
    deltaPct: claimedLamports > 0n ? (Number(deltaLamports) / Number(claimedLamports)) * 100 : 0,
  };

  return {
    query: String(query),
    resolved: resolvedPayload(resolved),
    totals,
    solPriceUsd,
    // When the input was a mint, this is that coin's own earnings — the figure
    // the UI used to fill with the creator's lifetime total across all coins.
    coinEarnings: resolved.mint ? coins.find((c) => c.mint === resolved.mint) || null : null,
    coins,
    coinsTruncated: shares.truncated,
    insights,
    reconciliation,
    fetchedAt: new Date().toISOString(),
  };
}

module.exports = {
  getCreatorFees,
  getEarningsBreakdown,
  fetchCoin,
  fetchTimelinePage,
  fetchTotals,
  fetchAllShares,
  fetchCoinEarnings,
  resolveInput,
  socialVaultAddress,
};
