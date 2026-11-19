'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { stringParam, isAddress, isNumericId, isUsername } = require('../lib/validate.js');
const { InputError } = require('../lib/errors.js');

test('stringParam returns the trimmed value', () => {
  assert.equal(stringParam({ q: '  abc ' }, 'q'), 'abc');
});

test('stringParam rejects missing, blank, repeated and oversize values', () => {
  assert.throws(() => stringParam({}, 'q'), { name: 'InputError', message: 'missing query param `q`' });
  assert.throws(() => stringParam({ q: '   ' }, 'q'), InputError);
  assert.throws(() => stringParam({ q: ['a', 'b'] }, 'q'), { message: 'query param `q` must be given once' });
  assert.throws(() => stringParam({ q: 'x'.repeat(513) }, 'q'), { message: /longer than 512/ });
  assert.throws(() => stringParam({ q: 'abcd' }, 'q', { maxLength: 3 }), InputError);
});

test('stringParam treats an absent optional value as undefined', () => {
  assert.equal(stringParam({}, 'cursor', { optional: true }), undefined);
  assert.equal(stringParam({ cursor: '' }, 'cursor', { optional: true }), undefined);
});

test('isAddress accepts 32-44 base58 characters only', () => {
  assert.equal(isAddress('11111111111111111111111111111111'), true);
  assert.equal(isAddress('G7kMSSkTWt5wP2UrqV5RWq9kuuppihXfCRmrmvTc56TH'), true);
  assert.equal(isAddress('1'.repeat(31)), false);
  assert.equal(isAddress('1'.repeat(45)), false);
  assert.equal(isAddress('0OIl'.repeat(10)), false, '0, O, I and l are not base58');
});

test('isNumericId', () => {
  assert.equal(isNumericId('44196397'), true);
  assert.equal(isNumericId('12a'), false);
  assert.equal(isNumericId('1'.repeat(25)), false);
});

test('isUsername follows each platform\'s rules', () => {
  assert.equal(isUsername('github', 'octo-cat'), true);
  assert.equal(isUsername('github', '-octo'), false);
  assert.equal(isUsername('github', 'octo--cat'), false);
  assert.equal(isUsername('github', 'a'.repeat(40)), false);

  assert.equal(isUsername('x', 'jack_1'), true);
  assert.equal(isUsername('x', 'a'.repeat(16)), false);
  assert.equal(isUsername('x', 'ja.ck'), false);

  assert.equal(isUsername('pump', 'alice.sol'), true);
  assert.equal(isUsername('pump', 'a-b_c'), true);
});

test('isUsername never accepts a path segment or URL syntax', () => {
  for (const platform of ['github', 'x', 'pump']) {
    for (const value of ['.', '..', '...', '../admin', 'a/b', 'a?b', 'a#b', 'a%2e', '']) {
      assert.equal(isUsername(platform, value), false, `${platform}: ${JSON.stringify(value)}`);
    }
  }
});
