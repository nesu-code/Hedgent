/**
 * Pure assembly of a Polymarket market from CLI arguments, a Gamma lookup and
 * an opening reading: argument validation, the end-date rule, the band and the
 * frozen manifest block. No network and no chain here, so it is unit-tested.
 */
import type { PolymarketBlock } from '../benchmark/index.js';
import {
  DEFAULT_BAND_POINTS, POLYMARKET_FORMULA, POLYMARKET_SOURCES, TOLERANCE_POINTS, gammaUrl, isPolymarketSlug, polymarketBand,
  type GammaOutcome, type PolymarketReading,
} from '../benchmark/polymarket.js';
import type { CreateMarketInput } from './create.js';

export interface PolymarketArgs {
  slug: string | undefined;
  outcome?: string;
  /** Band half-width in probability points, 1..49. */
  bandPoints?: number;
  durationSeconds: number;
  settleWindowSeconds: number;
  /** Unix seconds "now", used to project our expiry. */
  now: number;
}

const shorten = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

export function validatePolymarketArgs(a: PolymarketArgs): { slug: string; outcome: string; bandPoints: number } {
  if (!a.slug) throw new Error('--pm-slug is required for --kind polymarket (the slug in the Polymarket URL)');
  if (!isPolymarketSlug(a.slug)) throw new Error('--pm-slug must be lowercase letters, digits and dashes, as in the polymarket.com/event URL');
  const outcome = a.outcome ?? 'Yes';
  if (outcome.length === 0 || outcome.length > 32) throw new Error('--outcome must be 1 to 32 characters (default Yes)');
  const bandPoints = a.bandPoints ?? DEFAULT_BAND_POINTS;
  if (!Number.isInteger(bandPoints) || bandPoints < 1 || bandPoints > 49) throw new Error('--band for polymarket is in probability points, an integer 1..49 (default 20)');
  return { slug: a.slug, outcome, bandPoints };
}

/**
 * Everything createMarket needs for a Polymarket series. Throws when the
 * Polymarket market would resolve before we can settle: its end date must be
 * at or after our expiry plus the settlement window, otherwise the odds could
 * pin to 0 or 1 and the feed would refuse to settle.
 */
export function buildPolymarketSpec(
  args: PolymarketArgs,
  market: GammaOutcome,
  reading: PolymarketReading,
): Pick<CreateMarketInput, 'underlying' | 'polymarket' | 'reading' | 'labels' | 'lowerE6' | 'upperE6'> {
  const { slug, outcome, bandPoints } = validatePolymarketArgs(args);
  if (market.closed || !market.active) throw new Error(`Polymarket market ${slug} is closed or inactive`);
  if (market.endDate === null) throw new Error(`Polymarket lists no end date for ${slug}; refusing to guess when it resolves`);
  const settleBy = args.now + args.durationSeconds + args.settleWindowSeconds;
  if (market.endDate < settleBy) {
    throw new Error(
      `Polymarket ends ${new Date(market.endDate * 1000).toISOString()}, before our expiry plus settlement window `
      + `(${new Date(settleBy * 1000).toISOString()}); it could resolve before we settle. Use a shorter --duration or a later market`,
    );
  }
  const p0 = BigInt(reading.priceMicros);
  const { lowerE6, upperE6 } = polymarketBand(p0, bandPoints);
  const polymarket: PolymarketBlock = {
    slug,
    tokenId: market.tokenId,
    outcome,
    title: shorten(market.question, 80),
    endDate: market.endDate,
    sources: [...POLYMARKET_SOURCES],
    tolerancePoints: TOLERANCE_POINTS,
    bandPoints,
    formula: POLYMARKET_FORMULA,
  };
  return {
    underlying: 'polymarket',
    polymarket,
    lowerE6,
    upperE6,
    // The price leg rides in gpuHourlyMicros as micro-probability; the LLM leg is unused.
    reading: { inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: reading.priceMicros, sourceObservedAt: reading.observedAt, gpuQuotes: reading.quotes },
    labels: {
      mode: 'live',
      modelSku: 'unused (single-asset index)',
      llmSource: 'https://github.com/nesu-code/Hedgent',
      gpuSku: shorten(`Polymarket ${outcome} odds, ${slug}: average of Gamma outcomePrices and CLOB midpoint, 2 sources`, 128),
      gpuSource: gammaUrl(slug),
    },
  };
}
