import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maxHedgeUnits } from '../src/agent/policy.js';

const base = {
  paidMicros: 250_000n,
  riskBps: 5_000n, // 50% of the bill
  orderSpendMicros: 1_000_000n,
  budgetRemainingMicros: 1_000_000n,
  walletSpendableMicros: 1_000_000n,
  orderUnits: 1_000n,
  quoteMaxUnits: 1_000n,
  availableClaims: 1_000n,
  unitPriceMicros: 500_000n,
};

test('proportional cap: risk share of the paid bill divided by price', () => {
  // 250000 * 5000/10000 = 125000 micros cap; at 0.5 USDC per unit -> 250 units... wait: cap/price = 125000/500000 = 0 units floor
  assert.equal(maxHedgeUnits(base), 0n);
  // full risk at same price: cap 250000 -> floor(250000/500000) = 0
  assert.equal(maxHedgeUnits({ ...base, riskBps: 10_000n }), 0n);
  // cheaper price: 250000 cap / 100000 price = 2 units
  assert.equal(maxHedgeUnits({ ...base, riskBps: 10_000n, unitPriceMicros: 100_000n }), 2n);
});

test('each cap independently binds', () => {
  const rich = { ...base, riskBps: 10_000n, unitPriceMicros: 1_000n }; // cap 250000 -> 250 units max
  assert.equal(maxHedgeUnits(rich), 250n);
  assert.equal(maxHedgeUnits({ ...rich, orderSpendMicros: 100_000n }), 100n, 'order spend cap');
  assert.equal(maxHedgeUnits({ ...rich, budgetRemainingMicros: 50_000n }), 50n, 'budget cap');
  assert.equal(maxHedgeUnits({ ...rich, walletSpendableMicros: 10_000n }), 10n, 'wallet cap');
  assert.equal(maxHedgeUnits({ ...rich, orderUnits: 5n }), 5n, 'order units cap');
  assert.equal(maxHedgeUnits({ ...rich, quoteMaxUnits: 7n }), 7n, 'quote max cap');
  assert.equal(maxHedgeUnits({ ...rich, availableClaims: 3n }), 3n, 'inventory cap');
});

test('integer division floors, never rounds up', () => {
  // cap 250000 at price 33333 -> floor(7.5) = 7
  assert.equal(maxHedgeUnits({ ...base, riskBps: 10_000n, unitPriceMicros: 33_333n }), 7n);
});

test('zero caps yield zero units', () => {
  assert.equal(maxHedgeUnits({ ...base, budgetRemainingMicros: 0n }), 0n);
  assert.equal(maxHedgeUnits({ ...base, riskBps: 0n }), 0n);
  assert.equal(maxHedgeUnits({ ...base, availableClaims: 0n }), 0n);
});

test('invalid inputs rejected', () => {
  assert.throws(() => maxHedgeUnits({ ...base, riskBps: 10_001n }), TypeError);
  assert.throws(() => maxHedgeUnits({ ...base, riskBps: -1n }), TypeError);
  assert.throws(() => maxHedgeUnits({ ...base, unitPriceMicros: 0n }), TypeError);
  assert.throws(() => maxHedgeUnits({ ...base, unitPriceMicros: 1_000_001n }), TypeError);
  assert.throws(() => maxHedgeUnits({ ...base, paidMicros: -1n }), TypeError);
  assert.throws(() => maxHedgeUnits({ ...base, quoteMaxUnits: -1n }), TypeError);
});

test('floor division of proportional share is exact integer math', () => {
  // paid 7 micros at 50% -> 3 micros cap (floor), never 4
  assert.equal(maxHedgeUnits({ ...base, paidMicros: 7n, riskBps: 5_000n, unitPriceMicros: 1n }), 3n);
});

test('an exposure profile replaces the bill-proportional cap; other caps still bind', async () => {
  const { sizingBillBasis, maxHedgeUnits } = await import('../src/agent/policy.js');
  assert.equal(sizingBillBasis(500_000n, false), 500_000n);
  const base = { riskBps: 10_000n, orderSpendMicros: 800_000n, budgetRemainingMicros: 1_000_000n, walletSpendableMicros: 900_000n, orderUnits: 5n, quoteMaxUnits: 10n, availableClaims: 10n, unitPriceMicros: 660_000n };
  // a $0.50 bill cannot buy a $0.66 claim ...
  assert.equal(maxHedgeUnits({ ...base, paidMicros: sizingBillBasis(500_000n, false) }), 0n);
  // ... but with a profile the exposure target is the size, and the order-spend cap still applies
  assert.equal(maxHedgeUnits({ ...base, paidMicros: sizingBillBasis(500_000n, true) }), 1n);
});
