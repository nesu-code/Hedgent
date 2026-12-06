/**
 * Live probability (the YES price, 0..1) of one named Polymarket market, from
 * two public APIs that need no key:
 *
 *   gamma: GET https://gamma-api.polymarket.com/markets?slug=<slug>
 *          outcomes / outcomePrices / clobTokenIds are JSON strings; the price
 *          of the chosen outcome is outcomePrices[i].
 *   clob:  GET https://clob.polymarket.com/midpoint?token_id=<id>
 *          {"mid":"0.064"}, the midpoint of the order book for that token.
 *
 * HONEST LIMITS. This is a 2-source feed, not the 3-of-4 quorum the spot feeds
 * use, and both sources are run by the same company and read the same market,
 * so they are not independent venues: agreement guards against a parse error,
 * a stale cache or a thin one-sided book, not against Polymarket itself being
 * wrong or manipulated. A reading is accepted only when BOTH answer and they
 * are within TOLERANCE_POINTS percentage points; the value is their average.
 * A market that is closed, inactive or pinned near 0 or 1 is refused, so we
 * never settle on an event that has already resolved.
 *
 * The market settles on the ODDS at expiry, not on the final yes/no outcome.
 */
import { median } from './gpu-feed.js';
import type { GpuQuote } from './index.js';
import { isRecord } from '../lib/guards.js';

export const GAMMA_URL = 'https://gamma-api.polymarket.com/markets';
export const CLOB_URL = 'https://clob.polymarket.com/midpoint';
export const POLYMARKET_SOURCES = ['gamma-outcomePrices', 'clob-midpoint'] as const;

/** Largest allowed gap between the two sources, in probability points (0.03 = 3 points). */
export const TOLERANCE_POINTS = 3;
/** Prices at or beyond these are treated as resolved or pinned and refused. */
export const MIN_PROB = 0.01;
export const MAX_PROB = 0.99;
/** Default band half-width in probability points (see polymarketBand). */
export const DEFAULT_BAND_POINTS = 20;
/** A band narrower than this many points each side means the odds are too close to 0 or 1 to hedge. */
export const MIN_BAND_POINTS = 2;

/** Human-readable formula, frozen in every Polymarket manifest. */
export const POLYMARKET_FORMULA =
  'index = 100 * p / p0 where p is the average of gamma outcomePrices[outcome] and clob midpoint(tokenId), both required and within 3 points; '
  + 'band = p0 -/+ d with d = min(bandPoints, p0 - 0.01, 0.99 - p0), lowerE6 = floor(1e8 * (p0 - d) / p0), upperE6 = floor(1e8 * (p0 + d) / p0)';

const TIMEOUT_MS = 12_000;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;
export const isPolymarketSlug = (v: unknown): v is string => typeof v === 'string' && SLUG_RE.test(v);

const toMicros = (p: number) => BigInt(Math.round(p * 1_000_000));

export interface PolymarketRef {
  slug: string;
  tokenId: string;
  outcome: string;
}

/** What the Gamma API says about one outcome of one market. */
export interface GammaOutcome {
  question: string;
  tokenId: string;
  price: number;
  /** Unix seconds, null when Polymarket lists no end date. */
  endDate: number | null;
  active: boolean;
  closed: boolean;
}

/** Gamma returns arrays as JSON-encoded strings; accept a real array too. */
function jsonArray(value: unknown, name: string): unknown[] {
  let v = value;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      throw new Error(`gamma: ${name} is not valid JSON`);
    }
  }
  if (!Array.isArray(v)) throw new Error(`gamma: ${name} is not an array`);
  return v;
}

/** Reduce a Gamma `?slug=` response to the chosen outcome. Throws on anything unexpected. */
export function parseGamma(body: unknown, slug: string, outcome: string): GammaOutcome {
  const row = Array.isArray(body) ? body.find((r) => isRecord(r) && r.slug === slug) : null;
  if (!isRecord(row)) throw new Error(`gamma: no market with slug ${slug}`);
  const outcomes = jsonArray(row.outcomes, 'outcomes');
  const prices = jsonArray(row.outcomePrices, 'outcomePrices');
  const tokens = jsonArray(row.clobTokenIds, 'clobTokenIds');
  const i = outcomes.findIndex((o) => typeof o === 'string' && o.toLowerCase() === outcome.toLowerCase());
  if (i === -1) throw new Error(`gamma: outcome ${outcome} not in ${JSON.stringify(outcomes)}`);
  if (prices.length !== outcomes.length || tokens.length !== outcomes.length) throw new Error('gamma: outcomes, prices and token ids differ in length');
  const price = Number(prices[i]);
  const tokenId = tokens[i];
  if (!Number.isFinite(price) || price < 0 || price > 1) throw new Error(`gamma: bad price ${String(prices[i])}`);
  if (typeof tokenId !== 'string' || !/^\d{1,100}$/.test(tokenId)) throw new Error('gamma: bad token id');
  const end = typeof row.endDate === 'string' ? Date.parse(row.endDate) : NaN;
  return {
    question: typeof row.question === 'string' ? row.question : slug,
    tokenId,
    price,
    endDate: Number.isFinite(end) ? Math.floor(end / 1000) : null,
    active: row.active === true,
    closed: row.closed === true,
  };
}

/** CLOB midpoint for one token. */
export function parseMidpoint(body: unknown): number {
  if (!isRecord(body)) throw new Error('clob: not an object');
  const mid = Number(body.mid);
  if (typeof body.mid !== 'string' || !Number.isFinite(mid) || mid < 0 || mid > 1) throw new Error('clob: bad midpoint');
  return mid;
}

/** Accept a pair of readings: neither pinned, within tolerance; returns their average. */
export function reconcile(gamma: GammaOutcome, clobMid: number): number {
  if (gamma.closed || !gamma.active) throw new Error('polymarket market is closed or inactive; refusing to price a resolved event');
  for (const [name, p] of [['gamma', gamma.price], ['clob', clobMid]] as const) {
    if (p < MIN_PROB || p > MAX_PROB) throw new Error(`${name} price ${p} is pinned near 0 or 1; the event looks resolved`);
  }
  if (Math.abs(gamma.price - clobMid) * 100 > TOLERANCE_POINTS) {
    throw new Error(`polymarket sources disagree: gamma ${gamma.price} vs clob ${clobMid} (more than ${TOLERANCE_POINTS} points)`);
  }
  return (gamma.price + clobMid) / 2;
}

async function getJson(fetcher: typeof fetch, url: string, label: string): Promise<unknown> {
  const res = await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
  if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`${label}: response is not JSON`);
  }
}

export const gammaUrl = (slug: string) => `${GAMMA_URL}?slug=${encodeURIComponent(slug)}`;
export const clobUrl = (tokenId: string) => `${CLOB_URL}?token_id=${encodeURIComponent(tokenId)}`;

/** Look a market up by slug (market creation): resolves the token id, title and end date. */
export async function lookupPolymarket(slug: string, outcome = 'Yes', fetcher: typeof fetch = fetch): Promise<GammaOutcome> {
  return parseGamma(await getJson(fetcher, gammaUrl(slug), 'gamma'), slug, outcome);
}

export interface PolymarketReading {
  /** Micro-probability: 1_000_000 = 100% chance. */
  priceMicros: string;
  quotes: GpuQuote[];
  failures: string[];
  observedAt: number;
}

export interface PolymarketFeedOptions {
  /** Rolling window of accepted readings whose median is published. */
  windowSeconds?: number;
  fetcher?: typeof fetch;
  clock?: () => number;
}

/**
 * Stateful feed for streaming. Both sources must answer and agree on every
 * reading (no stale reuse: an odds feed that is down is a feed that is down).
 * The Gamma token id must equal the frozen one, so a slug can never be
 * repointed to a different market after the manifest is published.
 */
export function createPolymarketFeed(ref: PolymarketRef, opts: PolymarketFeedOptions = {}) {
  const window = opts.windowSeconds ?? 300;
  const clock = opts.clock ?? (() => Math.floor(Date.now() / 1000));
  const fetcher = opts.fetcher ?? fetch;
  const history: { at: number; value: number }[] = [];

  return async function read(): Promise<PolymarketReading> {
    const now = clock();
    const [g, c] = await Promise.allSettled([
      getJson(fetcher, gammaUrl(ref.slug), 'gamma').then((b) => parseGamma(b, ref.slug, ref.outcome)),
      getJson(fetcher, clobUrl(ref.tokenId), 'clob').then(parseMidpoint),
    ]);
    const failures = [g, c].flatMap((r, i) => (r.status === 'rejected'
      ? [`${i === 0 ? 'gamma' : 'clob'}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`]
      : []));
    if (g.status !== 'fulfilled' || c.status !== 'fulfilled') throw new Error(`polymarket needs both sources: ${failures.join('; ')}`);
    if (g.value.tokenId !== ref.tokenId) throw new Error(`gamma token id ${g.value.tokenId} differs from the frozen ${ref.tokenId}`);
    const value = reconcile(g.value, c.value);

    history.push({ at: now, value });
    while (history.length && now - history[0].at > window) history.shift();
    const smoothed = median(history.map((h) => h.value));
    return {
      priceMicros: toMicros(smoothed).toString(),
      quotes: [{ source: 'gamma', micros: toMicros(g.value.price).toString() }, { source: 'clob', micros: toMicros(c.value).toString() }],
      failures,
      observedAt: now,
    };
  };
}

/** One-shot reading (no smoothing): used to open a market at its baseline. */
export function readPolymarket(ref: PolymarketRef, fetcher: typeof fetch = fetch): Promise<PolymarketReading> {
  return createPolymarketFeed(ref, { fetcher, windowSeconds: 0 })();
}

/**
 * Band on the index scale (100 = 1e8) from the opening probability p0.
 * d = min(bandPoints/100, p0 - 0.01, 0.99 - p0), so p0 +/- d stays inside
 * [0.01, 0.99] and the band is symmetric in probability around the open.
 * lowerE6 = floor(1e8 * (p0 - d) / p0), upperE6 = floor(1e8 * (p0 + d) / p0);
 * always lower < 1e8 < upper while d > 0. Example: p0 = 0.40, 20 points gives
 * 0.20..0.60, index 50..150. p0 = 0.064 gives d = 0.054, 0.01..0.118, index 15.6..184.4.
 */
export function polymarketBand(p0Micros: bigint, bandPoints = DEFAULT_BAND_POINTS): { lowerE6: bigint; upperE6: bigint; dMicros: bigint } {
  if (p0Micros <= 0n || p0Micros >= 1_000_000n) throw new Error('opening probability must be inside (0, 1)');
  const min = (a: bigint, b: bigint) => (a < b ? a : b);
  const dMicros = min(min(BigInt(Math.round(bandPoints * 10_000)), p0Micros - 10_000n), 990_000n - p0Micros);
  if (dMicros < BigInt(MIN_BAND_POINTS * 10_000)) {
    throw new Error(`odds of ${Number(p0Micros) / 10_000}% are too close to 0 or 100% to hedge (need at least ${MIN_BAND_POINTS} points of room each side)`);
  }
  return {
    dMicros,
    lowerE6: (100_000_000n * (p0Micros - dMicros)) / p0Micros,
    upperE6: (100_000_000n * (p0Micros + dMicros)) / p0Micros,
  };
}
