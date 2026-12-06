/**
 * Spot price of one asset (see underlyings.ts) from public exchange or
 * aggregator APIs, no keys. Each source is reduced to one USD-per-unit number;
 * the composite is the median of the sources that answered, and fewer than
 * MIN_SOURCES valid answers is an error. Same quorum, stale-reuse and
 * rolling-median discipline as the H100 feed.
 *
 * Probed without keys for BTC, ETH, HBAR and PAXG: Coinbase, Kraken, Binance
 * and CoinGecko list all four assets. Hyperliquid (perps exchange, allMids mid
 * prices) is a fifth source for those four only; USDT is not listed there, so
 * usdt-usd stays on four. The quorum is 3 either way: 3-of-5 for a market
 * created with Hyperliquid, 3-of-4 for one created before it. Were a source to
 * drop an asset, it must be removed from that asset's spec and the quorum
 * lowered in the docs, never faked.
 *
 * Which sources a market uses is frozen in its manifest: the hashed `gpuSku`
 * label names them (see spotSourcesFor). A manifest whose label does not name
 * Hyperliquid keeps exactly its original four sources.
 *
 * SAUCE (SaucerSwap's token) is the thinner case: it is on neither Coinbase,
 * Binance nor Hyperliquid, so it uses Kraken, MEXC, CoinGecko and the
 * SaucerSwap API (a DEX price), 3-of-4, with a 10% outlier cut against the
 * median (see maxDeviationPct in underlyings.ts).
 *
 * USD/IDR (the rupiah) reads four currency-rate sources instead: open.er-api.com and Frankfurter (ECB) publish
 * about once a day, Coinbase exchange-rates and Indodax (USDT/IDR) are live. Quorum 3-of-4 with a 2% outlier cut
 * against the median. A source that reports its own timestamp is refused only when older than the kind's
 * maxSourceAgeSeconds (4 days, so a daily rate 20 hours old, or the ECB's Friday rate on a Monday, still counts).
 *
 * Cadence: Coinbase, Kraken and Binance are last-trade tickers that move every
 * few seconds; CoinGecko's aggregate refreshes roughly every 1-2 minutes.
 * The Hedera mirror node /network/exchangerate is deliberately NOT a source for
 * HBAR: it is the network's fee-conversion rate, updated hourly and lagging
 * spot by several percent.
 */
import { median } from './gpu-feed.js';
import type { GpuQuote } from './index.js';
import { underlyingSpec, type UnderlyingKind } from './underlyings.js';
import { isRecord } from '../lib/guards.js';

export const MIN_SOURCES = 3;
const TIMEOUT_MS = 12_000;

/** The four sources every market created before Hyperliquid was added is frozen to. */
export const LEGACY_SPOT_SOURCES = ['coinbase', 'kraken', 'binance', 'coingecko'] as const;
export const SPOT_SOURCES = [...LEGACY_SPOT_SOURCES, 'hyperliquid'] as const;
/** SAUCE-only sources: MEXC (CEX) and the SaucerSwap API (DEX pools). Not part of any BTC/ETH/HBAR/gold market. */
export type SpotSource = (typeof SPOT_SOURCES)[number] | 'mexc' | 'saucerswap' | 'openerapi' | 'frankfurter' | 'coinbasefx' | 'indodax';

/** Sources for a market created now: the four legacy ones plus Hyperliquid where it lists the asset. */
export function currentSpotSources(kind: UnderlyingKind): readonly SpotSource[] {
  const fixed: readonly SpotSource[] | undefined = underlyingSpec(kind).sources;
  if (fixed) return fixed;
  return underlyingSpec(kind).hyperliquid ? SPOT_SOURCES : LEGACY_SPOT_SOURCES;
}

/**
 * Sources frozen for an existing market. The manifest hash covers `gpuSku`, whose label lists the
 * sources; only a label naming Hyperliquid (written at creation for new markets) adds it. Every
 * older manifest therefore keeps its original four sources, with no manifest schema change.
 */
export function spotSourcesFor(kind: UnderlyingKind, frozenSku: string): readonly SpotSource[] {
  const fixed: readonly SpotSource[] | undefined = underlyingSpec(kind).sources;
  if (fixed) return fixed;
  return /hyperliquid/i.test(frozenSku) && underlyingSpec(kind).hyperliquid ? SPOT_SOURCES : LEGACY_SPOT_SOURCES;
}

const toMicros = (usd: number) => BigInt(Math.round(usd * 1_000_000));

/** Bounds for one asset; anything outside is a parse error. */
export interface Bounds { min: number; max: number }

function inBounds(usd: number, b: Bounds): number {
  if (!Number.isFinite(usd) || usd < b.min || usd > b.max) throw new Error(`price ${usd} out of bounds`);
  return usd;
}

export function parseCoinbase(body: unknown, b: Bounds): number {
  if (!isRecord(body) || !isRecord(body.data)) throw new Error('coinbase: no data');
  return inBounds(Number(body.data.amount), b);
}

/** Last trade price. Kraken keys the result by its own internal pair name (e.g. XXBTZUSD), so take the single entry. */
export function parseKraken(body: unknown, b: Bounds): number {
  const pair = isRecord(body) && isRecord(body.result) ? Object.values(body.result)[0] : null;
  if (!isRecord(pair) || !Array.isArray(pair.c)) throw new Error('kraken: no ticker');
  return inBounds(Number(pair.c[0]), b);
}

/** Quoted in USDT, treated as USD (USDT peg risk is part of the basis noted in the docs). */
export function parseBinance(body: unknown, b: Bounds): number {
  if (!isRecord(body)) throw new Error('binance: not an object');
  return inBounds(Number(body.price), b);
}

export function parseCoingecko(body: unknown, id: string, b: Bounds): number {
  const row = isRecord(body) ? body[id] : null;
  if (!isRecord(row)) throw new Error(`coingecko: no ${id}`);
  return inBounds(Number(row.usd), b);
}

/** Mid price from POST /info {"type":"allMids"}: one object of strings keyed by coin. */
export function parseHyperliquid(body: unknown, coin: string, b: Bounds): number {
  if (!isRecord(body)) throw new Error('hyperliquid: not an object');
  const mid = body[coin];
  if (typeof mid !== 'string') throw new Error(`hyperliquid: no ${coin}`);
  return inBounds(Number(mid), b);
}

/** MEXC spot ticker: {"symbol":"SAUCEUSDT","price":"0.00751"}, quoted in USDT and treated as USD. */
export function parseMexc(body: unknown, b: Bounds): number {
  if (!isRecord(body)) throw new Error('mexc: not an object');
  return inBounds(Number(body.price), b);
}

/** SaucerSwap GET /tokens/<id>: `priceUsd` is derived from its on-chain pools (a DEX price), also checked against the token id. */
export function parseSaucerswap(body: unknown, tokenId: string, b: Bounds): number {
  if (!isRecord(body) || body.id !== tokenId) throw new Error(`saucerswap: no token ${tokenId}`);
  return inBounds(Number(body.priceUsd), b);
}

/** What a source's own timestamp is checked against: `now` and the oldest acceptable age, both in seconds. */
export interface Freshness { now: number; maxAgeSeconds: number }

function fresh(source: string, reportedAt: number, f?: Freshness): void {
  if (!f || !Number.isFinite(reportedAt) || reportedAt <= 0) return;
  if (f.now - reportedAt > f.maxAgeSeconds) throw new Error(`${source}: data is ${Math.round((f.now - reportedAt) / 3600)}h old, limit ${Math.round(f.maxAgeSeconds / 3600)}h`);
}

/** open.er-api.com /v6/latest/USD: rates.IDR, refreshed about once a day (`time_last_update_unix`). */
export function parseOpenErApi(body: unknown, b: Bounds, f?: Freshness): number {
  if (!isRecord(body) || !isRecord(body.rates)) throw new Error('openerapi: no rates');
  if (body.result !== undefined && body.result !== 'success') throw new Error('openerapi: result is not success');
  fresh('openerapi', Number(body.time_last_update_unix), f);
  return inBounds(Number(body.rates.IDR), b);
}

/** Frankfurter (ECB reference rates, one fix per working day): rates.IDR and the fix date (`date`, YYYY-MM-DD, taken as 00:00 UTC). */
export function parseFrankfurter(body: unknown, b: Bounds, f?: Freshness): number {
  if (!isRecord(body) || !isRecord(body.rates)) throw new Error('frankfurter: no rates');
  if (typeof body.date === 'string') fresh('frankfurter', Date.parse(`${body.date}T00:00:00Z`) / 1000, f);
  return inBounds(Number(body.rates.IDR), b);
}

/** Coinbase /v2/exchange-rates?currency=USD: data.rates.IDR, a string, live. */
export function parseCoinbaseFx(body: unknown, b: Bounds): number {
  if (!isRecord(body) || !isRecord(body.data) || !isRecord(body.data.rates)) throw new Error('coinbasefx: no rates');
  return inBounds(Number(body.data.rates.IDR), b);
}

/** Indodax /api/ticker/usdtidr: ticker.last, a string. A crypto venue quoting USDT, treated as USD like the other USDT feeds. */
export function parseIndodax(body: unknown, b: Bounds, f?: Freshness): number {
  if (!isRecord(body) || !isRecord(body.ticker)) throw new Error('indodax: no ticker');
  fresh('indodax', Number(body.ticker.server_time), f);
  return inBounds(Number(body.ticker.last), b);
}

export function sourceUrls(kind: UnderlyingKind): Partial<Record<SpotSource, string>> {
  const s = underlyingSpec(kind);
  return {
    ...(s.coinbase ? { coinbase: `https://api.coinbase.com/v2/prices/${s.coinbase}/spot` } : {}),
    ...(s.kraken ? { kraken: `https://api.kraken.com/0/public/Ticker?pair=${s.kraken}` } : {}),
    ...(s.binance ? { binance: `https://api.binance.com/api/v3/ticker/price?symbol=${s.binance}` } : {}),
    ...(s.coingecko ? { coingecko: `https://api.coingecko.com/api/v3/simple/price?ids=${s.coingecko}&vs_currencies=usd` } : {}),
    ...(s.hyperliquid ? { hyperliquid: 'https://api.hyperliquid.xyz/info' } : {}),
    ...(kind === 'usd-idr' ? {
      openerapi: 'https://open.er-api.com/v6/latest/USD',
      frankfurter: 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=IDR',
      coinbasefx: 'https://api.coinbase.com/v2/exchange-rates?currency=USD',
      indodax: 'https://indodax.com/api/ticker/usdtidr',
    } : {}),
    ...(s.mexc ? { mexc: `https://api.mexc.com/api/v3/ticker/price?symbol=${s.mexc}` } : {}),
    ...(s.saucerswap ? { saucerswap: `https://api.saucerswap.finance/tokens/${s.saucerswap}` } : {}),
  };
}

async function readSource(kind: UnderlyingKind, source: SpotSource, fetcher: typeof fetch, now: number): Promise<number> {
  const spec = underlyingSpec(kind);
  const b = { min: spec.minUsd, max: spec.maxUsd };
  const maxAge = spec.maxSourceAgeSeconds;
  const f: Freshness | undefined = maxAge === undefined ? undefined : { now, maxAgeSeconds: maxAge };
  const init: RequestInit = { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' };
  if (source === 'hyperliquid') {
    init.method = 'POST';
    init.headers = { 'content-type': 'application/json' };
    init.body = JSON.stringify({ type: 'allMids' });
  }
  const url = sourceUrls(kind)[source];
  if (!url) throw new Error(`${source}: not a source for ${spec.label}`);
  const res = await fetcher(url, init);
  if (!res.ok) throw new Error(`${source}: HTTP ${res.status}`);
  const body: unknown = await res.json();
  switch (source) {
    case 'coinbase': return parseCoinbase(body, b);
    case 'kraken': return parseKraken(body, b);
    case 'binance': return parseBinance(body, b);
    case 'coingecko': return parseCoingecko(body, spec.coingecko ?? '', b);
    case 'hyperliquid': return parseHyperliquid(body, spec.hyperliquid ?? '', b);
    case 'mexc': return parseMexc(body, b);
    case 'saucerswap': return parseSaucerswap(body, spec.saucerswap ?? '', b);
    case 'openerapi': return parseOpenErApi(body, b, f);
    case 'frankfurter': return parseFrankfurter(body, b, f);
    case 'coinbasefx': return parseCoinbaseFx(body, b);
    case 'indodax': return parseIndodax(body, b, f);
  }
}

/** The composite reuses GpuQuote's {source, micros} shape; micros are micro-USD per unit of the asset. */
export interface SpotReading {
  priceMicros: string;
  quotes: GpuQuote[];
  failures: string[];
  observedAt: number;
}

export interface SpotFeedOptions {
  /** How long a source's last good price may stand in when it fails. */
  sourceTtlSeconds?: number;
  /** Rolling window of composite readings whose median is published. */
  windowSeconds?: number;
  /** Sources to read; defaults to the four legacy ones. New markets pass currentSpotSources, existing ones spotSourcesFor. */
  sources?: readonly SpotSource[];
  fetcher?: typeof fetch;
  clock?: () => number;
}

/**
 * Stateful feed for streaming: a failed source reuses its last good price for
 * up to `sourceTtlSeconds` (tagged `<source>:cached`), and the published value
 * is the median of composites seen over `windowSeconds`.
 */
export function createSpotFeed(kind: UnderlyingKind, opts: SpotFeedOptions = {}) {
  const ttl = opts.sourceTtlSeconds ?? 600;
  const window = opts.windowSeconds ?? 300;
  const clock = opts.clock ?? (() => Math.floor(Date.now() / 1000));
  const fetcher = opts.fetcher ?? fetch;
  const sources = opts.sources ?? LEGACY_SPOT_SOURCES;
  const label = underlyingSpec(kind).label;
  const lastGood = new Map<string, { micros: string; at: number }>();
  const history: { at: number; micros: number }[] = [];

  return async function read(): Promise<SpotReading> {
    const now = clock();
    const results = await Promise.allSettled(sources.map((s) => readSource(kind, s, fetcher, now)));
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
    // Thin assets only: drop any source far from the median before counting the quorum, so one pushed DEX pool or a
    // broken ticker cannot move the composite. The median of the survivors is what is published.
    const maxDev = underlyingSpec(kind).maxDeviationPct;
    if (maxDev !== undefined && quotes.length >= MIN_SOURCES) {
      const mid = median(quotes.map((q) => Number(q.micros)));
      for (let i = quotes.length - 1; i >= 0; i--) {
        if (Math.abs(Number(quotes[i].micros) - mid) / mid * 100 > maxDev) {
          failures.push(`${quotes[i].source}: outlier, more than ${maxDev}% from the median`);
          quotes.splice(i, 1);
        }
      }
    }
    if (quotes.length < MIN_SOURCES) {
      throw new Error(`only ${quotes.length} of ${sources.length} ${label} sources usable: ${failures.join('; ')}`);
    }

    history.push({ at: now, micros: median(quotes.map((q) => Number(q.micros))) });
    while (history.length && now - history[0].at > window) history.shift();
    const smoothed = median(history.map((h) => h.micros));
    return { priceMicros: BigInt(Math.round(smoothed)).toString(), quotes, failures, observedAt: now };
  };
}

/** One-shot composite (no smoothing, no stale reuse): used to open a market at its baseline. */
export function readSpot(kind: UnderlyingKind, fetcher: typeof fetch = fetch, sources?: readonly SpotSource[]): Promise<SpotReading> {
  return createSpotFeed(kind, { fetcher, sources, windowSeconds: 0, sourceTtlSeconds: 0 })();
}
