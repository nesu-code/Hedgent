export const MICROS_PER_UNIT = 1_000_000;
export const MIN_COST_DELTA_PCT = -30;
export const MAX_COST_DELTA_PCT = 30;
export const DEFAULT_COST_DELTA_PCT = 18;

export type PositionSide = 'long' | 'short';
export type MarketRegime = 'drop' | 'balanced' | 'spike';

export interface PositionPayoff {
  deltaPercent: number;
  longMicros: number;
  shortMicros: number;
  longUsdc: string;
  shortUsdc: string;
  longPercent: number;
  shortPercent: number;
  regime: MarketRegime;
}

/**
 * Computes complementary 1.00 USDC LONG/SHORT payouts across a bounded [-30%, +30%]
 * compute-cost move, mirroring Hedgent's fully collateralized pair invariant.
 */
export function computePositionPayoff(deltaPercent: number): PositionPayoff {
  const span = MAX_COST_DELTA_PCT - MIN_COST_DELTA_PCT;
  const clamped = Math.min(MAX_COST_DELTA_PCT, Math.max(MIN_COST_DELTA_PCT, deltaPercent));
  const ratio = (clamped - MIN_COST_DELTA_PCT) / span;

  const longMicros = Math.floor(ratio * MICROS_PER_UNIT);
  const shortMicros = MICROS_PER_UNIT - longMicros;
  const longPercent = (longMicros / MICROS_PER_UNIT) * 100;
  const shortPercent = 100 - longPercent;

  let regime: MarketRegime = 'balanced';
  if (clamped <= -15) regime = 'drop';
  else if (clamped >= 15) regime = 'spike';

  return {
    deltaPercent: clamped,
    longMicros,
    shortMicros,
    longUsdc: (longMicros / MICROS_PER_UNIT).toFixed(2),
    shortUsdc: (shortMicros / MICROS_PER_UNIT).toFixed(2),
    longPercent,
    shortPercent,
    regime,
  };
}
