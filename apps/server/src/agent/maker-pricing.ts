/** Pure pricing rule for the example market-maker agent (src/examples/agent-maker.ts). */
const MICROS = 1_000_000n;

/**
 * Sell price for one claim side: fair value plus the spread, shaded cheaper on the side the
 * maker holds more of (to rebalance inventory) but never below fair + half the spread.
 * Rounded up in the maker's favor and clamped to the contract's 1..1e6 price range.
 */
export function askPrice(fair: bigint, spreadBps: bigint, heldSide: bigint, heldOther: bigint, skewBpsPerUnit: bigint): bigint {
  const half = spreadBps / 2n;
  let skew = (heldSide - heldOther) * skewBpsPerUnit;
  if (skew > half) skew = half;
  if (skew < -half) skew = -half;
  const price = (fair * (10_000n + spreadBps - skew) + 9_999n) / 10_000n;
  return price < 1n ? 1n : price > MICROS ? MICROS : price;
}
