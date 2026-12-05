import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askPrice } from '../src/agent/maker-pricing.js';

test('ask is fair plus spread, rounded up in the maker favor', () => {
  assert.equal(askPrice(500_000n, 300n, 5n, 5n, 20n), 515_000n);
  assert.equal(askPrice(333_333n, 300n, 0n, 0n, 20n), 343_333n); // 343332.99 rounds up
});

test('excess inventory shades the price down but never below fair plus half the spread', () => {
  const flat = askPrice(400_000n, 300n, 5n, 5n, 20n);
  const heavy = askPrice(400_000n, 300n, 10n, 0n, 20n); // skew 200bps capped at 150
  const veryHeavy = askPrice(400_000n, 300n, 100n, 0n, 20n);
  assert.ok(heavy < flat);
  assert.equal(heavy, veryHeavy);
  assert.equal(heavy, 406_000n); // fair * (1 + 150bps)
  const light = askPrice(400_000n, 300n, 0n, 100n, 20n);
  assert.equal(light, 418_000n); // fair * (1 + 450bps), skew capped at +150
});

test('price is clamped to the contract range 1..1e6', () => {
  assert.equal(askPrice(0n, 300n, 0n, 0n, 20n), 1n);
  assert.equal(askPrice(1_000_000n, 300n, 0n, 0n, 20n), 1_000_000n);
});
