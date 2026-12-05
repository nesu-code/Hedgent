/**
 * Claim pricing. `longPayoutMicros` mirrors HedgentMarket.settle exactly, so the
 * "fair" value shown before expiry is the payout if the market settled at the
 * current index. Maker quotes add a spread on top and stay inside 1..1e6.
 */
export const MICROS_PER_UNIT = 1_000_000n;
const BPS = 10_000n;

export type ClaimSide = 'LONG' | 'SHORT';

export function longPayoutMicros(indexE6: bigint, lowerE6: bigint, upperE6: bigint): bigint {
  if (indexE6 <= lowerE6) return 0n;
  if (indexE6 >= upperE6) return MICROS_PER_UNIT;
  return ((indexE6 - lowerE6) * MICROS_PER_UNIT) / (upperE6 - lowerE6);
}

export function fairMicros(side: ClaimSide, indexE6: bigint, lowerE6: bigint, upperE6: bigint): bigint {
  const long = longPayoutMicros(indexE6, lowerE6, upperE6);
  return side === 'LONG' ? long : MICROS_PER_UNIT - long;
}

/** Ask price: fair value marked up by `spreadBps`, rounded up, clamped to the contract's 1..1e6 bounds. */
export function askMicros(fair: bigint, spreadBps: bigint): bigint {
  const marked = (fair * (BPS + spreadBps) + BPS - 1n) / BPS;
  if (marked < 1n) return 1n;
  return marked > MICROS_PER_UNIT ? MICROS_PER_UNIT : marked;
}
