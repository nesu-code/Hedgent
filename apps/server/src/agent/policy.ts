/**
 * Deterministic hedge sizing seam. Pure integer math, no I/O — the only
 * place a hedge size is ever computed, so caps can be audited independently
 * of any model output.
 */
import { INT64_MAX } from '../lib/guards.js';
export type Side = 'LONG' | 'SHORT' | 'HOLD';

function requireNonNegative(value: bigint, name: string): void {
  if (value < 0n) throw new TypeError(`${name} must not be negative`);
  if (value > INT64_MAX) throw new TypeError(`${name} exceeds int64 range`);
}

/**
 * What the proportional cap is measured against. Without an exposure profile a hedge is a share of the
 * paid inference bill. With one, the exposure's remaining target is the size and the bill must not shrink
 * it (a $0.50 bill could otherwise never buy a $0.66 claim); every other cap still applies.
 */
export function sizingBillBasis(paidMicros: bigint, exposureProfileActive: boolean): bigint {
  return exposureProfileActive ? INT64_MAX : paidMicros;
}

export function maxHedgeUnits(input: {
  paidMicros: bigint;
  riskBps: bigint;
  orderSpendMicros: bigint;
  budgetRemainingMicros: bigint;
  walletSpendableMicros: bigint;
  orderUnits: bigint;
  quoteMaxUnits: bigint;
  availableClaims: bigint;
  unitPriceMicros: bigint;
}): bigint {
  requireNonNegative(input.paidMicros, 'paidMicros');
  requireNonNegative(input.orderSpendMicros, 'orderSpendMicros');
  requireNonNegative(input.budgetRemainingMicros, 'budgetRemainingMicros');
  requireNonNegative(input.walletSpendableMicros, 'walletSpendableMicros');
  requireNonNegative(input.orderUnits, 'orderUnits');
  requireNonNegative(input.quoteMaxUnits, 'quoteMaxUnits');
  requireNonNegative(input.availableClaims, 'availableClaims');
  if (input.riskBps < 0n || input.riskBps > 10_000n) throw new TypeError('riskBps must be within 0..10000');
  if (input.unitPriceMicros <= 0n || input.unitPriceMicros > 1_000_000n) {
    throw new TypeError('unitPriceMicros must be within 1..1000000');
  }

  const proportional = (input.paidMicros * input.riskBps) / 10_000n;
  let cap = proportional;
  if (input.orderSpendMicros < cap) cap = input.orderSpendMicros;
  if (input.budgetRemainingMicros < cap) cap = input.budgetRemainingMicros;
  if (input.walletSpendableMicros < cap) cap = input.walletSpendableMicros;

  const affordable = cap / input.unitPriceMicros;
  let units = affordable;
  if (input.orderUnits < units) units = input.orderUnits;
  if (input.quoteMaxUnits < units) units = input.quoteMaxUnits;
  if (input.availableClaims < units) units = input.availableClaims;
  return units;
}
