'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../src/format.js');

test('escapeHtml escapes every character that can break out of text or an attribute', async () => {
  const { escapeHtml } = await load();
  assert.equal(escapeHtml(`<img src=x onerror="alert('1')">&`), '&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(5), '5');
});

test('safeUrl allows absolute http(s) URLs only', async () => {
  const { safeUrl } = await load();
  assert.equal(safeUrl('https://ipfs.io/ipfs/Qm123'), 'https://ipfs.io/ipfs/Qm123');
  assert.equal(safeUrl('http://example.com/a.png'), 'http://example.com/a.png');
  for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:image/svg+xml,<svg/onload=alert(1)>', 'vbscript:x', '/relative.png', '//evil.test/x', '', null, 42]) {
    assert.equal(safeUrl(bad), '', String(bad));
  }
});

test('safeUrl output cannot break out of a quoted attribute', async () => {
  const { safeUrl } = await load();
  const out = safeUrl('https://evil.test/x.png?a="><script>alert(1)</script>');
  assert.doesNotMatch(out, /["<>]/);
});

test('short abbreviates long addresses only', async () => {
  const { short } = await load();
  assert.equal(short('G7kMSSkTWt5wP2UrqV5RWq9kuuppihXfCRmrmvTc56TH'), 'G7kM…56TH');
  assert.equal(short('abc'), 'abc');
  assert.equal(short(null), '');
});

test('formatSol and formatUsd pick precision by magnitude', async () => {
  const { formatSol, formatUsd } = await load();
  assert.equal(formatSol('0'), '0');
  assert.equal(formatSol('0.0001234'), '1.23e-4');
  assert.equal(formatSol(0.5), '0.5000');
  assert.equal(formatSol(12.3456), '12.346');
  assert.equal(formatSol(2856.25), '2,856.25');
  assert.equal(formatSol(-0.5), '-0.5000');
  assert.equal(formatSol('nope'), '0');

  assert.equal(formatUsd(1234.5), '1,234.50');
  assert.equal(formatUsd(1234.5, 0), '1,235');
  assert.equal(formatUsd(0.001), '0.0010');
  assert.equal(formatUsd(undefined), '0');
});

test('fmtAgo buckets by days', async () => {
  const { fmtAgo } = await load();
  const now = Date.parse('2026-07-01T00:00:00Z');
  assert.equal(fmtAgo('2026-07-01T00:00:00Z', now), 'today');
  assert.equal(fmtAgo('2026-06-30T00:00:00Z', now), 'yesterday');
  assert.equal(fmtAgo('2026-06-21T00:00:00Z', now), '10d ago');
  assert.equal(fmtAgo('2026-03-01T00:00:00Z', now), '4mo ago');
  assert.equal(fmtAgo('2024-06-01T00:00:00Z', now), '2y ago');
  assert.equal(fmtAgo('garbage', now), '');
});

test('fmtDate returns empty for missing or invalid input', async () => {
  const { fmtDate } = await load();
  assert.equal(fmtDate(null), '');
  assert.equal(fmtDate('not a date'), '');
  assert.match(fmtDate('2026-03-01T09:14:00Z'), /2026/);
});

test('lamportsToSolString is exact past 2^53 lamports and rounds half up', async () => {
  const { lamportsToSolString } = await load();
  assert.equal(lamportsToSolString('9007199254740993', 9), '9007199.254740993');
  assert.equal(lamportsToSolString('1000000000'), '1.0000');
  assert.equal(lamportsToSolString('123456789'), '0.1235');
  assert.equal(lamportsToSolString('50000', 4), '0.0001');
  assert.equal(lamportsToSolString('49999', 4), '0.0000');
  assert.equal(lamportsToSolString('1500000000', 0), '2');
  assert.equal(lamportsToSolString('-1500000', 3), '-0.002');
  assert.equal(lamportsToSolString('1.5'), '0', 'non-integers are rejected, not misread');
});
