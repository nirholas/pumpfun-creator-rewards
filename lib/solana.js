'use strict';
// Base58 and program-derived-address helpers, using node:crypto and BigInt so
// the server needs no Solana SDK.
const { createHash } = require('node:crypto');

const B58_ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/**
 * Encode bytes as base58 (Bitcoin alphabet, as Solana uses).
 *
 * Each leading zero byte becomes a leading `1`, so a 32-byte key always
 * round-trips: the all-zero key is `11111111111111111111111111111111`.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function b58enc(bytes) {
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;

  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);

  const digits = [];
  while (n > 0n) {
    digits.push(B58_ALPHA[Number(n % 58n)]);
    n /= 58n;
  }
  return '1'.repeat(zeros) + digits.reverse().join('');
}

/**
 * Decode a base58 string into exactly 32 bytes (a Solana public key).
 *
 * @param {string} s
 * @returns {Uint8Array}
 * @throws {Error} on a non-base58 character or a value that does not fit 32 bytes
 */
function b58decPubkey(s) {
  let n = 0n;
  for (const c of s) {
    const digit = B58_ALPHA.indexOf(c);
    if (digit < 0) throw new Error(`invalid base58 character ${JSON.stringify(c)}`);
    n = n * 58n + BigInt(digit);
  }
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  if (n !== 0n) throw new Error('base58 value does not fit in 32 bytes');
  return out;
}

const ED25519_P = (1n << 255n) - 19n;
const ED25519_D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;

function modP(x) {
  return ((x % ED25519_P) + ED25519_P) % ED25519_P;
}

function powModP(base, exp) {
  let result = 1n;
  let b = modP(base);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % ED25519_P;
    b = (b * b) % ED25519_P;
    e >>= 1n;
  }
  return result;
}

/**
 * Whether 32 bytes decompress to a point on the ed25519 curve. Mirrors
 * curve25519-dalek's `CompressedEdwardsY::decompress().is_some()`, which is
 * what Solana's `find_program_address` uses to reject on-curve candidates.
 *
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
function isOnEd25519Curve(bytes) {
  let y = 0n;
  for (let i = 0; i < 32; i++) y |= BigInt(bytes[i]) << BigInt(8 * i);
  y &= (1n << 255n) - 1n;
  const y2 = (y * y) % ED25519_P;
  const u = modP(y2 - 1n);
  const v = modP(ED25519_D * y2 + 1n);
  const x2 = (u * powModP(v, ED25519_P - 2n)) % ED25519_P;
  if (x2 === 0n) return true;
  // Euler's criterion: x² has a square root iff x²^((p-1)/2) == 1.
  return powModP(x2, (ED25519_P - 1n) / 2n) === 1n;
}

/**
 * Solana `findProgramAddress`: the first off-curve address, trying bump seeds
 * from 255 down.
 *
 * @param {Buffer[]} seeds
 * @param {string} programId base58 program id
 * @returns {{ address: string, bump: number }}
 */
function findProgramAddress(seeds, programId) {
  const programBytes = Buffer.from(b58decPubkey(programId));
  const marker = Buffer.from('ProgramDerivedAddress');
  for (let bump = 255; bump >= 0; bump--) {
    const hash = createHash('sha256')
      .update(Buffer.concat([...seeds, Buffer.from([bump]), programBytes, marker]))
      .digest();
    if (!isOnEd25519Curve(hash)) return { address: b58enc(hash), bump };
  }
  throw new Error('no viable bump seed for program address');
}

module.exports = { b58enc, b58decPubkey, isOnEd25519Curve, findProgramAddress };
