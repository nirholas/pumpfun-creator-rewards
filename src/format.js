// Pure formatting and escaping helpers for the UI. No DOM access, so they run
// under node:test as well as in the browser.

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * Escape text for an HTML text node or a quoted attribute value.
 *
 * @param {unknown} s
 * @returns {string}
 */
export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

/**
 * An upstream-supplied URL, made safe for an `href` or `src` attribute:
 * absolute http(s) only, HTML-escaped. Anything else (javascript:, data:,
 * relative paths, junk) yields ''.
 *
 * @param {unknown} url
 * @returns {string}
 */
export function safeUrl(url) {
  if (typeof url !== 'string' || !url) return '';
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
  return escapeHtml(parsed.href);
}

/** `Abcd…wxyz` for a long address; short strings pass through. */
export function short(addr) {
  if (!addr || addr.length < 12) return addr || '';
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

/** SOL with precision that suits its size. */
export function formatSol(s) {
  const n = Number(s);
  if (!Number.isFinite(n) || n === 0) return '0';
  if (Math.abs(n) < 0.001) return n.toExponential(2);
  if (Math.abs(n) < 1) return n.toFixed(4);
  if (Math.abs(n) < 1000) return n.toFixed(3);
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/** USD with grouping; sub-cent amounts keep four decimals. */
export function formatUsd(s, maxFrac = 2) {
  const n = Number(s);
  if (!Number.isFinite(n) || n === 0) return '0';
  if (Math.abs(n) < 0.01) return n.toFixed(4);
  return n.toLocaleString('en-US', { minimumFractionDigits: maxFrac > 0 ? 2 : 0, maximumFractionDigits: maxFrac });
}

/** "3d ago", "5mo ago": a payout's recency is the signal, not its wall-clock date. */
export function fmtAgo(ts, now = Date.now()) {
  const then = new Date(ts).getTime();
  if (!Number.isFinite(then)) return '';
  const days = Math.floor((now - then) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

/** "Mar 1, 2026, 09:14 AM", or '' for a missing or invalid timestamp. */
export function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/**
 * Exact lamports (an integer string) as SOL with `digits` decimals, without
 * going through a float, so amounts past 2^53 lamports still print exactly.
 *
 * @param {string | number | bigint} lamports
 * @param {number} digits 0-9
 * @returns {string}
 */
export function lamportsToSolString(lamports, digits = 4) {
  let n;
  try {
    n = BigInt(lamports);
  } catch {
    return '0';
  }
  const negative = n < 0n;
  if (negative) n = -n;
  const scale = 10n ** BigInt(9 - digits);
  const rounded = (n + scale / 2n) / scale;
  const unit = 10n ** BigInt(digits);
  const whole = rounded / unit;
  const frac = digits > 0 ? `.${(rounded % unit).toString().padStart(digits, '0')}` : '';
  return `${negative ? '-' : ''}${whole}${frac}`;
}
