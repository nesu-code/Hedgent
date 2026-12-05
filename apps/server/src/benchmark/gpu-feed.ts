/**
 * H100 SXM rental price from public provider APIs (no keys). Each source is
 * reduced to one USD-per-GPU-hour number; the composite is the median of the
 * sources that answered, and fewer than MIN_SOURCES valid answers is an error
 * rather than a thinner index. Every source price is kept as evidence.
 */
import type { GpuQuote } from './index.js';
import { isRecord } from '../lib/guards.js';

export const MIN_SOURCES = 3;
const TIMEOUT_MS = 12_000;
// Plausible bounds for one H100 GPU-hour; anything outside is a parse error.
const MIN_USD = 0.5;
const MAX_USD = 20;

const VAST_QUERY = encodeURIComponent(JSON.stringify({
  gpu_name: { eq: 'H100 SXM' }, rentable: { eq: true }, verified: { eq: true }, order: [['dph_total', 'asc']], limit: 10,
}));

export const GPU_SOURCES = {
  vast: `https://console.vast.ai/api/v0/bundles/?q=${VAST_QUERY}`,
  runpod: 'https://api.runpod.io/graphql',
  verda: 'https://api.datacrunch.io/v1/instance-types',
  shadeform: 'https://api.shadeform.ai/v1/instances/types',
} as const;

export type GpuSource = keyof typeof GPU_SOURCES;

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const toMicros = (usd: number) => BigInt(Math.round(usd * 1_000_000));

function inBounds(usd: number): number {
  if (!Number.isFinite(usd) || usd < MIN_USD || usd > MAX_USD) throw new Error(`price ${usd} out of bounds`);
  return usd;
}

/** Median per-GPU price of the cheapest verified, rentable H100 SXM offers. */
export function parseVast(body: unknown): number {
  if (!isRecord(body) || !Array.isArray(body.offers)) throw new Error('vast: no offers');
  const prices = body.offers
    .filter((o): o is Record<string, number> => isRecord(o) && typeof o.dph_total === 'number' && typeof o.num_gpus === 'number' && o.num_gpus > 0)
    .map((o) => o.dph_total / o.num_gpus);
  if (!prices.length) throw new Error('vast: no priced offers');
  return inBounds(median(prices));
}

/** RunPod community-cloud on-demand price for H100 SXM. */
export function parseRunpod(body: unknown): number {
  const gpu = isRecord(body) && isRecord(body.data) && Array.isArray(body.data.gpuTypes) ? body.data.gpuTypes[0] : null;
  if (!isRecord(gpu) || typeof gpu.communityPrice !== 'number') throw new Error('runpod: no H100 price');
  return inBounds(gpu.communityPrice);
}

/** Verda (DataCrunch) spot price for a 1x H100 SXM5 instance. */
export function parseVerda(body: unknown): number {
  if (!Array.isArray(body)) throw new Error('verda: not a list');
  const single = body.find((t) => isRecord(t) && isRecord(t.gpu) && t.gpu.description === '1x H100 SXM5 80GB');
  if (!isRecord(single)) throw new Error('verda: no 1x H100 SXM5');
  return inBounds(Number(single.spot_price ?? single.price_per_hour));
}

/** Median per-GPU hourly price across Shadeform's H100 clouds. */
export function parseShadeform(body: unknown): number {
  if (!isRecord(body) || !Array.isArray(body.instance_types)) throw new Error('shadeform: no instance types');
  const prices = body.instance_types
    .filter((t) => isRecord(t) && isRecord(t.configuration) && t.configuration.gpu_type === 'H100'
      && typeof t.hourly_price === 'number' && typeof t.configuration.num_gpus === 'number' && t.configuration.num_gpus > 0)
    .map((t) => (t.hourly_price as number) / 100 / ((t.configuration as Record<string, number>).num_gpus));
  if (!prices.length) throw new Error('shadeform: no H100 offers');
  return inBounds(median(prices));
}

const PARSERS: Record<GpuSource, (body: unknown) => number> = {
  vast: parseVast, runpod: parseRunpod, verda: parseVerda, shadeform: parseShadeform,
};

const RUNPOD_QUERY = JSON.stringify({
  query: '{ gpuTypes(input:{id:"NVIDIA H100 80GB HBM3"}) { id communityPrice } }',
});

async function fetchSource(source: GpuSource, fetcher: typeof fetch): Promise<unknown> {
  const init: RequestInit = source === 'runpod'
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: RUNPOD_QUERY }
    : {};
  const res = await fetcher(GPU_SOURCES[source], { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
  if (!res.ok) throw new Error(`${source}: HTTP ${res.status}`);
  return res.json();
}

export interface GpuReading {
  gpuHourlyMicros: string;
  quotes: GpuQuote[];
  failures: string[];
  observedAt: number;
}

/** Composite H100 price: median over every source that answered, quorum MIN_SOURCES. */
export async function readH100(fetcher: typeof fetch = fetch): Promise<GpuReading> {
  const sources = Object.keys(GPU_SOURCES) as GpuSource[];
  const results = await Promise.allSettled(sources.map(async (s) => PARSERS[s](await fetchSource(s, fetcher))));
  const quotes: GpuQuote[] = [];
  const failures: string[] = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') quotes.push({ source: sources[i], micros: toMicros(r.value).toString() });
    else failures.push(`${sources[i]}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
  });
  if (quotes.length < MIN_SOURCES) throw new Error(`only ${quotes.length} of ${sources.length} GPU sources answered: ${failures.join('; ')}`);
  const composite = median(quotes.map((q) => Number(q.micros)));
  return { gpuHourlyMicros: BigInt(Math.round(composite)).toString(), quotes, failures, observedAt: Math.floor(Date.now() / 1000) };
}

export interface H100FeedOptions {
  /** How long a source's last good price may stand in when it fails. */
  sourceTtlSeconds?: number;
  /** Rolling window of composite readings whose median is published. */
  windowSeconds?: number;
  fetcher?: typeof fetch;
  clock?: () => number;
}

/**
 * Stateful H100 feed for streaming: a failed source reuses its last good price
 * for up to `sourceTtlSeconds` (tagged `<source>:cached` in the evidence), and
 * the published value is the median of composites seen over `windowSeconds`.
 * This keeps one flaky API or one rented-out cheap offer from swinging the index.
 */
export function createH100Feed(opts: H100FeedOptions = {}) {
  const ttl = opts.sourceTtlSeconds ?? 600;
  const window = opts.windowSeconds ?? 300;
  const clock = opts.clock ?? (() => Math.floor(Date.now() / 1000));
  const fetcher = opts.fetcher ?? fetch;
  const lastGood = new Map<string, { micros: string; at: number }>();
  const history: { at: number; micros: number }[] = [];

  return async function read(): Promise<GpuReading> {
    const now = clock();
    const sources = Object.keys(GPU_SOURCES) as GpuSource[];
    const results = await Promise.allSettled(sources.map(async (s) => PARSERS[s](await fetchSource(s, fetcher))));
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
    if (quotes.length < MIN_SOURCES) throw new Error(`only ${quotes.length} of ${sources.length} GPU sources usable: ${failures.join('; ')}`);

    history.push({ at: now, micros: median(quotes.map((q) => Number(q.micros))) });
    while (history.length && now - history[0].at > window) history.shift();
    const smoothed = median(history.map((h) => h.micros));
    return { gpuHourlyMicros: BigInt(Math.round(smoothed)).toString(), quotes, failures, observedAt: now };
  };
}
