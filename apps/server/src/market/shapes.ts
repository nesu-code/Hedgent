/**
 * Market shapes built from the same contract: asymmetric "tail" bands and
 * "threshold" (binary-style) markets. Pure functions, unit-tested; the CLI and
 * createMarket only wire them in.
 *
 * Every claim pays between $0 and $1 as the index crosses [lower, upper], so
 * the best case of a claim bought at fair value f is 1/f. A symmetric band
 * puts f near 0.50 (2x at most). Moving the band so the opening index sits
 * near one end makes one side cheap (a long shot) and the other expensive.
 * A threshold market is the limit: a very narrow band whose index 100 is the
 * strike, so the claims behave like Yes ($1 above the strike) and No.
 */
const BASELINE_INDEX_E6 = 100_000_000n;
export const MICROS_PER_UNIT = 1_000_000n;

/** The cheap side of a tail market must cost at least this much at open (best case 50x). */
export const MIN_CHEAP_FAIR = 0.02;
export const TAIL_LOWER_MIN_PCT = 1;
export const TAIL_UPPER_MAX_PCT = 300;
export const TAIL_WIDTH_MIN_PCT = 5;
export const TAIL_WIDTH_MAX_PCT = 250;

const pctE6 = (pct: number): bigint => BigInt(Math.round(pct * 1_000_000));

export interface TailBand {
  lowerE6: bigint;
  upperE6: bigint;
  /** Fair value of one Rises claim at the opening index (100). */
  risesFair: number;
  /** Fair value of the cheaper claim, and which side it is. */
  cheapFair: number;
  cheapSide: 'Rises' | 'Falls';
  /** Best case multiple of the cheaper claim bought at fair value (1 / fair). */
  cheapMultiple: number;
}

/**
 * Band as percentages of the opening price, e.g. 98 and 140: Rises starts paying at 98% of the
 * opening price and pays $1 at 140%. Throws a plain-language error on anything unsafe.
 */
export function tailBand(lowerPct: number, upperPct: number): TailBand {
  if (!Number.isFinite(lowerPct) || !Number.isFinite(upperPct)) throw new Error('--band-lower-pct and --band-upper-pct must be numbers');
  if (!(lowerPct < 100 && 100 < upperPct)) throw new Error(`the band must straddle the opening price: lower < 100 < upper (got ${lowerPct} and ${upperPct})`);
  if (lowerPct < TAIL_LOWER_MIN_PCT) throw new Error(`--band-lower-pct must be at least ${TAIL_LOWER_MIN_PCT}`);
  if (upperPct > TAIL_UPPER_MAX_PCT) throw new Error(`--band-upper-pct must be at most ${TAIL_UPPER_MAX_PCT}`);
  const width = upperPct - lowerPct;
  if (width < TAIL_WIDTH_MIN_PCT) throw new Error(`the band is too narrow: ${width.toFixed(2)} points wide, minimum ${TAIL_WIDTH_MIN_PCT}`);
  if (width > TAIL_WIDTH_MAX_PCT) throw new Error(`the band is too wide: ${width.toFixed(2)} points wide, maximum ${TAIL_WIDTH_MAX_PCT}`);
  const risesFair = (100 - lowerPct) / width;
  const cheapSide = risesFair <= 0.5 ? 'Rises' : 'Falls';
  const cheapFair = Math.min(risesFair, 1 - risesFair);
  if (cheapFair < MIN_CHEAP_FAIR) {
    throw new Error(`the cheap side would open at $${cheapFair.toFixed(4)}, below the $${MIN_CHEAP_FAIR.toFixed(2)} minimum (a ${Math.round(1 / cheapFair)}x claim is not a sensible product); widen the band toward 100`);
  }
  return { lowerE6: pctE6(lowerPct), upperE6: pctE6(upperPct), risesFair, cheapFair, cheapSide, cheapMultiple: 1 / cheapFair };
}

export const DEFAULT_THRESHOLD_WIDTH_PCT = 0.5;
export const THRESHOLD_WIDTH_MIN_PCT = 0.1;
export const THRESHOLD_WIDTH_MAX_PCT = 5;
/** A strike further than this from spot is refused (the claims would sit at $0/$1 from day one) unless forced. */
export const THRESHOLD_MAX_DISTANCE_PCT = 15;

export interface ThresholdSpec {
  /** Strike in micro-USD per unit: the manifest baseline, so index 100 = the strike. */
  strikeMicros: string;
  lowerE6: bigint;
  upperE6: bigint;
  /** Index the market opens at: 100 * spot / strike. */
  openingIndexE6: bigint;
  /** Distance of the strike from spot in percent of spot (positive: strike above spot). */
  distancePct: number;
}

/**
 * Binary-style market on `price > strike at expiry`. Index = 100 * price / strike, band = 100 +/- widthPct.
 * `spotMicros` is the opening reading, used only for the sanity check and the opening index.
 */
export function thresholdSpec(
  strikeUsd: number,
  spotMicros: bigint,
  bounds: { minUsd: number; maxUsd: number },
  opts: { widthPct?: number; force?: boolean } = {},
): ThresholdSpec {
  const widthPct = opts.widthPct ?? DEFAULT_THRESHOLD_WIDTH_PCT;
  if (!Number.isFinite(strikeUsd) || strikeUsd < bounds.minUsd || strikeUsd > bounds.maxUsd) throw new Error(`--threshold must be a USD price between ${bounds.minUsd} and ${bounds.maxUsd}`);
  if (!Number.isFinite(widthPct) || widthPct < THRESHOLD_WIDTH_MIN_PCT || widthPct > THRESHOLD_WIDTH_MAX_PCT) {
    throw new Error(`--threshold-width-pct must be between ${THRESHOLD_WIDTH_MIN_PCT} and ${THRESHOLD_WIDTH_MAX_PCT}`);
  }
  const strike = BigInt(Math.round(strikeUsd * 1_000_000));
  if (strike <= 0n || spotMicros <= 0n) throw new Error('strike and spot must be positive');
  const distancePct = (Number(strike) / Number(spotMicros) - 1) * 100;
  if (Math.abs(distancePct) > THRESHOLD_MAX_DISTANCE_PCT && !opts.force) {
    throw new Error(`the strike is ${distancePct.toFixed(1)}% from spot (limit ${THRESHOLD_MAX_DISTANCE_PCT}%): the claims would open pinned at $0 or $1. Pass --force to create it anyway`);
  }
  const offset = pctE6(widthPct);
  return {
    strikeMicros: strike.toString(),
    lowerE6: BASELINE_INDEX_E6 - offset,
    upperE6: BASELINE_INDEX_E6 + offset,
    openingIndexE6: (BASELINE_INDEX_E6 * spotMicros) / strike,
    distancePct,
  };
}

/** Fair value of a Rises claim at an index, mirroring the contract (for CLI previews). */
export function risesFairAt(indexE6: bigint, lowerE6: bigint, upperE6: bigint): number {
  if (indexE6 <= lowerE6) return 0;
  if (indexE6 >= upperE6) return 1;
  return Number(((indexE6 - lowerE6) * MICROS_PER_UNIT) / (upperE6 - lowerE6)) / 1e6;
}
