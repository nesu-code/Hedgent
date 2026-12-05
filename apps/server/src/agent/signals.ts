/**
 * Market signals the AI hedger reasons over. Pure functions of public index
 * history, the settlement band, the clock and the quotes on offer: no I/O, no
 * addresses or balances beyond the remaining budget, so the decision seam
 * stays auditable and replayable.
 */
const MICROS = 1_000_000;
const LOOKBACK_POINTS = 24;

export interface MarketSignals {
  /** Where the latest index sits inside the band: 0 = lower bound, 100 = upper bound (clamped). */
  bandPositionPct: number;
  /** Index move across the lookback window in basis points; null with fewer than 2 observations. */
  trendBps: number | null;
  /** Standard deviation of step-to-step index changes in basis points; null with fewer than 3 observations. */
  volatilityBps: number | null;
  secondsToExpiry: number;
  /** Fair payout per claim if the market settled at the latest index. */
  fairLongMicros: number;
  fairShortMicros: number;
  /** Quote price minus fair value, in micro-USDC per claim; null when that side has no usable quote. */
  longEdgeMicros: number | null;
  shortEdgeMicros: number | null;
  observationCount: number;
  budgetRemainingMicros: number;
}

export interface SignalInput {
  history: { observedAt: number; indexE6: string }[];
  indexE6: string;
  lowerE6: string;
  upperE6: string;
  expiry: number;
  now: number;
  longQuoteMicros?: bigint;
  shortQuoteMicros?: bigint;
  budgetRemainingMicros: bigint;
}

export function computeSignals(input: SignalInput): MarketSignals {
  const index = Number(input.indexE6);
  const lower = Number(input.lowerE6);
  const upper = Number(input.upperE6);
  if (!(upper > lower)) throw new TypeError('band upper must exceed lower');

  const frac = Math.min(1, Math.max(0, (index - lower) / (upper - lower)));
  const fairLongMicros = Math.round(frac * MICROS);
  const fairShortMicros = MICROS - fairLongMicros;

  const points = input.history.slice(-LOOKBACK_POINTS).map((p) => Number(p.indexE6));
  const trendBps = points.length >= 2 && points[0] > 0 ? Math.round(((points[points.length - 1] - points[0]) / points[0]) * 10_000) : null;

  let volatilityBps: number | null = null;
  if (points.length >= 3) {
    const steps = points.slice(1).map((p, i) => (points[i] > 0 ? ((p - points[i]) / points[i]) * 10_000 : 0));
    const mean = steps.reduce((a, b) => a + b, 0) / steps.length;
    volatilityBps = Math.round(Math.sqrt(steps.reduce((a, b) => a + (b - mean) ** 2, 0) / steps.length));
  }

  return {
    bandPositionPct: Math.round(frac * 100),
    trendBps,
    volatilityBps,
    secondsToExpiry: Math.max(0, input.expiry - input.now),
    fairLongMicros,
    fairShortMicros,
    longEdgeMicros: input.longQuoteMicros === undefined ? null : Number(input.longQuoteMicros) - fairLongMicros,
    shortEdgeMicros: input.shortQuoteMicros === undefined ? null : Number(input.shortQuoteMicros) - fairShortMicros,
    observationCount: points.length,
    budgetRemainingMicros: Number(input.budgetRemainingMicros),
  };
}

const fmt = (v: number | null, unit = '') => (v === null ? 'n/a' : `${v}${unit}`);

/** ' (2.0% of fair)' when both numbers exist and fair is positive, else ''. */
const edgePct = (edge: number | null, fair: number) => (edge === null || fair <= 0 ? '' : ` (${((edge / fair) * 100).toFixed(1)}% of fair)`);

/** One plain-text block for the model prompt. */
export function describeSignals(s: MarketSignals): string {
  return [
    `Index sits at ${s.bandPositionPct}% of the band (${s.observationCount} recent observations).`,
    `Trend over the window: ${fmt(s.trendBps, ' bps')}; step volatility: ${fmt(s.volatilityBps, ' bps')}.`,
    `Time to expiry: ${s.secondsToExpiry}s.`,
    `Fair value now: LONG ${s.fairLongMicros}, SHORT ${s.fairShortMicros} micro-USDC per claim.`,
    `Quote edge over fair (micro-USDC, lower is cheaper): LONG ${fmt(s.longEdgeMicros)}${edgePct(s.longEdgeMicros, s.fairLongMicros)}, SHORT ${fmt(s.shortEdgeMicros)}${edgePct(s.shortEdgeMicros, s.fairShortMicros)}.`,
    `Hedge budget remaining: ${s.budgetRemainingMicros} micro-USDC.`,
  ].join(' ');
}
