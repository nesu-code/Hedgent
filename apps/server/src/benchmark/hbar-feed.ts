/**
 * HBAR/USD spot from four public exchange/aggregator APIs (no keys). Each source
 * is reduced to one USD-per-HBAR number; the composite is the median of the
 * sources that answered, and fewer than MIN_SOURCES valid answers is an error.
 * Same quorum, stale-reuse and rolling-median discipline as the H100 feed.
 *
 * Cadence: Coinbase, Kraken and Binance are last-trade tickers that move every
 * few seconds; CoinGecko's aggregate refreshes roughly every 1-2 minutes.
 * The Hedera mirror node /network/exchangerate is deliberately NOT a source:
 * it is the network's fee-conversion rate, updated hourly and lagging spot by
 * several percent, so it would only add stale ballast to the median.
 */
import { median } from './gpu-feed.js';
import type { GpuQuote } from './index.js';
import { isRecord } from '../lib/guards.js';

export const MIN_SOURCES = 3;
const TIMEOUT_MS = 12_000;
// Plausible bounds for one HBAR in USD; anything outside is a parse error.
const MIN_USD = 0.005;
const MAX_USD = 2;

export const HBAR_SOURCES = {
  coinbase: 'https://api.coinbase.com/v2/prices/HBAR-USD/spot',
  kraken: 'https://api.kraken.com/0/public/Ticker?pair=HBARUSD',
  binance: 'https://api.binance.com/api/v3/ticker/price?symbol=HBARUSDT',
  coingecko: 'https://api.coingecko.com/api/v3/simple/price?ids=hedera-hashgraph&vs_currencies=usd',
} as const;

export type HbarSource = keyof typeof HBAR_SOURCES;

const toMicros = (usd: number) => BigInt(Math.round(usd * 1_000_000));

function inBounds(usd: number): number {
  if (!Number.isFinite(usd) || usd < MIN_USD || usd > MAX_USD) throw new Error(`price ${usd} out of bounds`);
  return usd;
}

export function parseCoinbase(body: unknown): number {
  if (!isRecord(body) || !isRecord(body.data)) throw new Error('coinbase: no data');
  return inBounds(Number(body.data.amount));
}

/** Last trade price of the HBAR/USD pair. */
export function parseKraken(body: unknown): number {
  const pair = isRecord(body) && isRecord(body.result) ? body.result.HBARUSD : null;
  if (!isRecord(pair) || !Array.isArray(pair.c)) throw new Error('kraken: no HBARUSD ticker');
  return inBounds(Number(pair.c[0]));
}

/** HBAR/USDT, treated as USD (USDT peg risk is part of the basis noted in the docs). */
export function parseBinance(body: unknown): number {
  if (!isRecord(body)) throw new Error('binance: not an object');
  return inBounds(Number(body.price));
}

export function parseCoingecko(body: unknown): number {
  const row = isRecord(body) ? body['hedera-hashgraph'] : null;
  if (!isRecord(row)) throw new Error('coingecko: no hedera-hashgraph');
  return inBounds(Number(row.usd));
}

const PARSERS: Record<HbarSource, (body: unknown) => number> = {
  coinbase: parseCoinbase, kraken: parseKraken, binance: parseBinance, coingecko: parseCoingecko,
};

async function readSource(source: HbarSource, fetcher: typeof fetch): Promise<number> {
  const res = await fetcher(HBAR_SOURCES[source], { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
  if (!res.ok) throw new Error(`${source}: HTTP ${res.status}`);
  return PARSERS[source](await res.json());
}

/** The composite reuses GpuQuote's {source, micros} shape; micros are micro-USD per HBAR here. */
export interface HbarReading {
  hbarUsdMicros: string;
  quotes: GpuQuote[];
  failures: string[];
  observedAt: number;
}

export interface HbarFeedOptions {
  /** How long a source's last good price may stand in when it fails. */
  sourceTtlSeconds?: number;
  /** Rolling window of composite readings whose median is published. */
  windowSeconds?: number;
  fetcher?: typeof fetch;
  clock?: () => number;
}

/**
 * Stateful feed for streaming: a failed source reuses its last good price for
 * up to `sourceTtlSeconds` (tagged `<source>:cached`), and the published value
 * is the median of composites seen over `windowSeconds`.
 */
export function createHbarFeed(opts: HbarFeedOptions = {}) {
  const ttl = opts.sourceTtlSeconds ?? 600;
  const window = opts.windowSeconds ?? 300;
  const clock = opts.clock ?? (() => Math.floor(Date.now() / 1000));
  const fetcher = opts.fetcher ?? fetch;
  const lastGood = new Map<string, { micros: string; at: number }>();
  const history: { at: number; micros: number }[] = [];

  return async function read(): Promise<HbarReading> {
    const now = clock();
    const sources = Object.keys(HBAR_SOURCES) as HbarSource[];
    const results = await Promise.allSettled(sources.map((s) => readSource(s, fetcher)));
    const quotes: GpuQuote[] = [];
    const failures: string[] = [];
    results.forEach((r, i) => {
      const source = sources[i];
      if (r.status === 'fulfilled') {
        const micros = toMicros(r.value).toString();
        lastGood.set(source, { micros, at: now });
        quotes.push({ source, micros });
        return;
      }
      failures.push(`${source}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
      const cached = lastGood.get(source);
      if (cached && now - cached.at <= ttl) quotes.push({ source: `${source}:cached`, micros: cached.micros });
    });
    if (quotes.length < MIN_SOURCES) throw new Error(`only ${quotes.length} of ${sources.length} HBAR sources usable: ${failures.join('; ')}`);

    history.push({ at: now, micros: median(quotes.map((q) => Number(q.micros))) });
    while (history.length && now - history[0].at > window) history.shift();
    const smoothed = median(history.map((h) => h.micros));
    return { hbarUsdMicros: BigInt(Math.round(smoothed)).toString(), quotes, failures, observedAt: now };
  };
}

/** One-shot composite (no smoothing, no stale reuse): used to open a market at its baseline. */
export function readHbar(fetcher: typeof fetch = fetch): Promise<HbarReading> {
  return createHbarFeed({ fetcher, windowSeconds: 0, sourceTtlSeconds: 0 })();
}
