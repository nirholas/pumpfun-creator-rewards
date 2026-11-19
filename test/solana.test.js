'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { b58enc, b58decPubkey, isOnEd25519Curve, findProgramAddress } = require('../lib/solana.js');
const { socialVaultAddress } = require('../lib/pump.js');

// Expected values below were produced by @solana/web3.js 1.98
// (PublicKey#toBase58 and PublicKey.findProgramAddressSync).

test('b58enc keeps leading zero bytes as leading 1s', () => {
  assert.equal(b58enc(new Uint8Array(32)), '11111111111111111111111111111111');

  const key = new Uint8Array(32);
  key[1] = 5;
  key[31] = 7;
  assert.equal(b58enc(key), '15RUhD9htUJ82v9oo7RJ6oqWyRf2hxAs42FpvTrqd2n');
});

test('b58decPubkey round-trips with b58enc', () => {
  for (const addr of [
    '11111111111111111111111111111111',
    '15RUhD9htUJ82v9oo7RJ6oqWyRf2hxAs42FpvTrqd2n',
    'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ',
  ]) {
    assert.equal(b58enc(b58decPubkey(addr)), addr);
  }
});

test('b58decPubkey rejects characters outside the alphabet and oversize values', () => {
  assert.throws(() => b58decPubkey('0OIl'), /invalid base58 character/);
  assert.throws(() => b58decPubkey('z'.repeat(50)), /does not fit/);
});

test('isOnEd25519Curve accepts the base point and rejects a PDA', () => {
  // The ed25519 base point, y = 4/5, in compressed form.
  const basePoint = Buffer.from('5866666666666666666666666666666666666666666666666666666666666666', 'hex');
  assert.equal(isOnEd25519Curve(basePoint), true);

  const pda = b58decPubkey('G7kMSSkTWt5wP2UrqV5RWq9kuuppihXfCRmrmvTc56TH');
  assert.equal(isOnEd25519Curve(pda), false);
});

test('findProgramAddress matches web3.js, bump included', () => {
  const seeds = [Buffer.from('social-fee-pda'), Buffer.from('44196397'), Buffer.from([1])];
  assert.deepEqual(findProgramAddress(seeds, 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ'), {
    address: 'BN9EyrFohTwd5naRUFMq6nVmG7qfNwFHnvLuULLqJKes',
    bump: 252,
  });
});

test('socialVaultAddress derives the pfee vault for each platform', () => {
  assert.equal(socialVaultAddress(2, '1234567'), 'G7kMSSkTWt5wP2UrqV5RWq9kuuppihXfCRmrmvTc56TH');
  assert.equal(socialVaultAddress(0, '42'), '4H5XdpVQk7CZUHM8g72dBSs93mWyLqNfAkwu2G6tWhdN');
  assert.equal(socialVaultAddress(6, '987654321'), '3Yz4vVmrY2p4p5TvKLBqpwUcoR59asj4fS8kkp8cHhUK');
  // This PDA's first byte is 0x00, which the old encoder dropped.
  assert.equal(socialVaultAddress(2, 234), '1tEQ2Dn57zkDhrTsHRss6phjHkUopu1XXAs3JEAjXuJ');
});
