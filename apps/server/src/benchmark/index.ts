/**
 * Typed canonical benchmark snapshots.
 *
 * The index blends an LLM token-cost observation with a GPU hourly-cost
 * observation at fixed 60/40 weights:
 *
 *   llm        = inputRateMicros * 1000 + outputRateMicros * 500   (micro USD)
 *   gpu        = gpuHourlyMicros                                    (micro USD)
 *   indexE6    = floor( 1e8 * (60*llm*gpuBase + 40*gpu*llmBase)
 *                       / (100 * llmBase * gpuBase) )
 *
 * Rates are quoted in micro USD per million tokens and micro USD per GPU
 * hour. The 1e6 token divisor cancels in the ratio, so the blend is computed
 * directly on the 1000-input/500-output weighted cost. Integer division
 * floors exactly once, at the final step.
 *
 * Snapshots are immutable bytes: there is no signing and no mutability. The
 * `live`/`replay` mode refers only to who supplies the observation — a
 * documented operator-recorded source reading (`retrieval: 'operator-recorded'`),
 * never an automated scrape. Baseline manifest numbers are static series
 * configuration and are never presented as live data.
 */
import { keccak256, stringToHex } from 'viem';
import { SLUG_RE, isRecord } from '../lib/guards.js';
import { UNDERLYINGS, UNDERLYING_KINDS, POLYMARKET_KIND, POLYMARKET_SPEC, isUnderlyingKind, type UnderlyingKind } from './underlyings.js';
import { POLYMARKET_SOURCES, isPolymarketSlug } from './polymarket.js';

export type BenchmarkMode = 'live' | 'replay';

export interface BenchmarkManifest {
  /**
   * v1: fixed 60/40 LLM/GPU blend. v2: adds `llmPercent` (0 = GPU-only, e.g. an H100 market).
   * v3: single-asset spot index; `underlying` names the asset. Its price leg reuses the
   * `gpu*` fields (gpuSku/gpuSource/baselineGpuHourlyMicros) as "price of the underlying",
   * and the LLM leg is unused (0%). Evidence for v3 labels the leg with its real units.
   */
  v: 1 | 2 | 3;
  seriesId: string;
  mode: BenchmarkMode;
  modelSku: string;
  llmSource: string;
  gpuSku: string;
  gpuSource: string;
  inputTokens: 1000;
  outputTokens: 500;
  baselineInputRateMicros: string;
  baselineOutputRateMicros: string;
  baselineGpuHourlyMicros: string;
  expiry: number;
  observationWindowSeconds: number;
  maxAgeSeconds: number;
  lowerE6: string;
  upperE6: string;
  llmPercent?: number;
  underlying?: ManifestUnderlying;
  /** Present exactly when `underlying` is 'polymarket': the one market this series is frozen to. */
  polymarket?: PolymarketBlock;
  /**
   * Present only on a binary-style "price above the strike at expiry" market (v3 spot kinds). The strike is the
   * baseline, so index 100 is the strike and the band is a narrow window around it. Omitted (not false) on every
   * other market so existing manifest hashes do not change.
   */
  threshold?: { strikeMicros: string };
  /** HedgentMarketV3 only: the settlement quorum and taker fee, frozen with the series so they cannot be swapped later. */
  quorum?: QuorumBlock;
}

export interface QuorumBlock {
  /** Lowercase EVM addresses of the 1..7 publishers allowed to sign the settlement Observation. */
  publishers: string[];
  /** Distinct publisher signatures needed to settle. */
  threshold: number;
  /** Taker fee on fills, in basis points (max 100). */
  feeBps: number;
  feeRecipient: string;
}

/** Spot underlyings supported by v3 manifests (registry in underlyings.ts), each priced in micro USD per unit. */
export type SpotUnderlying = UnderlyingKind;

/** Everything a v3 manifest can name: a spot asset or one Polymarket market's odds. */
export type ManifestUnderlying = SpotUnderlying | typeof POLYMARKET_KIND;

/**
 * The Polymarket market a series is frozen to. It is part of the manifest hash, so the slug, token id,
 * sources, tolerance and formula cannot change after the market is created.
 */
export interface PolymarketBlock {
  slug: string;
  /** CLOB token id of the priced outcome (the YES token for outcome "Yes"). */
  tokenId: string;
  outcome: string;
  /** Short market title, for display. */
  title: string;
  /** Polymarket's own end date, unix seconds. */
  endDate: number;
  sources: string[];
  /** Max gap between the two sources, in probability points. */
  tolerancePoints: number;
  /** Band half-width requested, in probability points (the band may be clipped, see polymarketBand). */
  bandPoints: number;
  formula: string;
}

/** One provider's price behind a composite GPU reading. */
export interface GpuQuote {
  source: string;
  micros: string;
}

export interface IndexObservation {
  observedAt: number;
  sourceObservedAt: number;
  inputRateMicros: string;
  outputRateMicros: string;
  gpuHourlyMicros: string;
  /** Per-provider prices when gpuHourlyMicros is a median of public feeds. */
  gpuQuotes?: GpuQuote[];
}

export interface BenchmarkSnapshot {
  v: 1;
  seriesId: string;
  mode: BenchmarkMode;
  manifestHash: `0x${string}`;
  evidenceHash: `0x${string}`;
  observedAt: number;
  sourceObservedAt: number;
  indexE6: string;
  canonicalSnapshot: string;
}

const INT_RE = /^(0|[1-9]\d{0,17})$/; // canonical non-negative integer, <= 18 digits
const POSITIVE_INT_RE = /^[1-9]\d{0,17}$/;
const MAX_WINDOW_SECONDS = 86_400;

function expectKeys(value: Record<string, unknown>, keys: readonly string[]): void {
  const unknown = Object.keys(value).filter((k) => !keys.includes(k));
  if (unknown.length > 0) throw new TypeError(`unexpected keys: ${unknown.join(',')}`);
  for (const key of keys) {
    if (!(key in value)) throw new TypeError(`missing key: ${key}`);
  }
}

function intString(value: unknown, name: string, positive: boolean): string {
  if (typeof value !== 'string' || !(positive ? POSITIVE_INT_RE : INT_RE).test(value)) {
    throw new TypeError(`${name} must be a canonical ${positive ? 'positive' : 'non-negative'} integer string`);
  }
  return value;
}

function unixSeconds(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive safe-integer unix timestamp`);
  }
  return value;
}

function httpsUrl(value: unknown, name: string): string {
  if (typeof value !== 'string') throw new TypeError(`${name} must be an https URL`);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new TypeError(`${name} must be an https URL`);
  }
  if (parsed.protocol !== 'https:') throw new TypeError(`${name} must be an https URL`);
  return value;
}

function boundedSku(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128) {
    throw new TypeError(`${name} must be a non-empty string of at most 128 characters`);
  }
  return value;
}

function windowSeconds(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > MAX_WINDOW_SECONDS) {
    throw new TypeError(`${name} must be a positive integer up to ${MAX_WINDOW_SECONDS} seconds`);
  }
  return value;
}

const MANIFEST_KEYS = [
  'v', 'seriesId', 'mode', 'modelSku', 'llmSource', 'gpuSku', 'gpuSource',
  'inputTokens', 'outputTokens', 'baselineInputRateMicros', 'baselineOutputRateMicros',
  'baselineGpuHourlyMicros', 'expiry', 'observationWindowSeconds', 'maxAgeSeconds',
  'lowerE6', 'upperE6',
] as const;

export function parseManifest(value: unknown): BenchmarkManifest {
  if (!isRecord(value)) throw new TypeError('manifest must be an object');
  if (value.v !== 1 && value.v !== 2 && value.v !== 3) throw new TypeError('manifest v must be 1, 2 or 3');
  const polymarket = value.v === 3 && value.underlying === POLYMARKET_KIND;
  const hasThreshold = 'threshold' in value;
  if (hasThreshold && (value.v !== 3 || polymarket)) throw new TypeError('threshold is only valid on a v3 spot-asset manifest');
  const quorumKeys = 'quorum' in value ? ['quorum'] : [];
  expectKeys(value, [...(value.v === 2 ? [...MANIFEST_KEYS, 'llmPercent']
    : value.v === 3 ? [...MANIFEST_KEYS, 'underlying', ...(polymarket ? ['polymarket'] : []), ...(hasThreshold ? ['threshold'] : [])] : MANIFEST_KEYS), ...quorumKeys]);
  if (value.v === 3 && !polymarket && !isUnderlyingKind(value.underlying)) {
    throw new TypeError(`underlying must be one of ${[...UNDERLYING_KINDS, POLYMARKET_KIND].join(', ')}`);
  }
  if (value.v === 2 && !(Number.isInteger(value.llmPercent) && (value.llmPercent as number) >= 0 && (value.llmPercent as number) <= 100)) {
    throw new TypeError('llmPercent must be an integer 0..100');
  }
  if (typeof value.seriesId !== 'string' || !SLUG_RE.test(value.seriesId)) {
    throw new TypeError('seriesId must match the slug format');
  }
  if (value.mode !== 'live' && value.mode !== 'replay') {
    throw new TypeError('mode must be live or replay');
  }
  if (value.inputTokens !== 1000) throw new TypeError('inputTokens must be 1000');
  if (value.outputTokens !== 500) throw new TypeError('outputTokens must be 500');
  const expiry = unixSeconds(value.expiry, 'expiry');
  const lowerE6 = intString(value.lowerE6, 'lowerE6', false);
  const upperE6 = intString(value.upperE6, 'upperE6', true);
  if (!(BigInt(upperE6) > BigInt(lowerE6))) throw new TypeError('upperE6 must exceed lowerE6');
  const baselineGpuHourlyMicros = intString(value.baselineGpuHourlyMicros, 'baselineGpuHourlyMicros', true);
  const threshold = hasThreshold ? parseThreshold(value.threshold, baselineGpuHourlyMicros, lowerE6, upperE6) : undefined;
  return {
    v: value.v,
    seriesId: value.seriesId,
    mode: value.mode,
    modelSku: boundedSku(value.modelSku, 'modelSku'),
    llmSource: httpsUrl(value.llmSource, 'llmSource'),
    gpuSku: boundedSku(value.gpuSku, 'gpuSku'),
    gpuSource: httpsUrl(value.gpuSource, 'gpuSource'),
    inputTokens: 1000,
    outputTokens: 500,
    baselineInputRateMicros: intString(value.baselineInputRateMicros, 'baselineInputRateMicros', true),
    baselineOutputRateMicros: intString(value.baselineOutputRateMicros, 'baselineOutputRateMicros', true),
    baselineGpuHourlyMicros,
    expiry,
    observationWindowSeconds: windowSeconds(value.observationWindowSeconds, 'observationWindowSeconds'),
    maxAgeSeconds: windowSeconds(value.maxAgeSeconds, 'maxAgeSeconds'),
    lowerE6,
    upperE6,
    ...(value.v === 2 ? { llmPercent: value.llmPercent as number } : {}),
    ...(value.v === 3 ? { underlying: value.underlying as ManifestUnderlying } : {}),
    ...(polymarket ? { polymarket: parsePolymarketBlock(value.polymarket) } : {}),
    ...(threshold ? { threshold } : {}),
    ...(quorumKeys.length ? { quorum: parseQuorumBlock(value.quorum) } : {}),
  };
}

/** The strike must be the baseline (index 100) and sit strictly inside the band, or the market is not a threshold market. */
function parseThreshold(value: unknown, baseline: string, lowerE6: string, upperE6: string): { strikeMicros: string } {
  if (!isRecord(value)) throw new TypeError('threshold must be an object');
  expectKeys(value, ['strikeMicros']);
  const strikeMicros = intString(value.strikeMicros, 'threshold.strikeMicros', true);
  if (strikeMicros !== baseline) throw new TypeError('threshold.strikeMicros must equal baselineGpuHourlyMicros (index 100 is the strike)');
  if (!(BigInt(lowerE6) < 100_000_000n && 100_000_000n < BigInt(upperE6))) throw new TypeError('a threshold band must straddle index 100');
  return { strikeMicros };
}

const ADDRESS_LOWER_RE = /^0x[0-9a-f]{40}$/;

function parseQuorumBlock(value: unknown): QuorumBlock {
  if (!isRecord(value)) throw new TypeError('quorum must be an object');
  expectKeys(value, ['publishers', 'threshold', 'feeBps', 'feeRecipient']);
  const { publishers, threshold, feeBps, feeRecipient } = value;
  if (!Array.isArray(publishers) || publishers.length < 1 || publishers.length > 7
    || !publishers.every((a) => typeof a === 'string' && ADDRESS_LOWER_RE.test(a)) || new Set(publishers).size !== publishers.length) {
    throw new TypeError('quorum.publishers must be 1..7 distinct lowercase EVM addresses');
  }
  if (!Number.isInteger(threshold) || (threshold as number) < 1 || (threshold as number) > publishers.length) {
    throw new TypeError('quorum.threshold must be an integer 1..publishers');
  }
  if (!Number.isInteger(feeBps) || (feeBps as number) < 0 || (feeBps as number) > 100) throw new TypeError('quorum.feeBps must be an integer 0..100');
  if (typeof feeRecipient !== 'string' || !ADDRESS_LOWER_RE.test(feeRecipient)) throw new TypeError('quorum.feeRecipient must be a lowercase EVM address');
  return { publishers: publishers as string[], threshold: threshold as number, feeBps: feeBps as number, feeRecipient };
}

const POLYMARKET_KEYS = ['slug', 'tokenId', 'outcome', 'title', 'endDate', 'sources', 'tolerancePoints', 'bandPoints', 'formula'] as const;

function parsePolymarketBlock(value: unknown): PolymarketBlock {
  if (!isRecord(value)) throw new TypeError('polymarket must be an object');
  expectKeys(value, POLYMARKET_KEYS);
  if (!isPolymarketSlug(value.slug)) throw new TypeError('polymarket.slug must be a Polymarket market slug');
  if (typeof value.tokenId !== 'string' || !/^\d{1,100}$/.test(value.tokenId)) throw new TypeError('polymarket.tokenId must be a numeric token id');
  const text = (v: unknown, name: string, max: number) => {
    if (typeof v !== 'string' || v.length === 0 || v.length > max) throw new TypeError(`polymarket.${name} must be a non-empty string of at most ${max} characters`);
    return v;
  };
  const points = (v: unknown, name: string, max: number) => {
    if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > max) throw new TypeError(`polymarket.${name} must be an integer 1..${max}`);
    return v as number;
  };
  if (!Array.isArray(value.sources) || value.sources.join('|') !== POLYMARKET_SOURCES.join('|')) {
    throw new TypeError(`polymarket.sources must be exactly ${POLYMARKET_SOURCES.join(', ')}`);
  }
  return {
    slug: value.slug,
    tokenId: value.tokenId,
    outcome: text(value.outcome, 'outcome', 32),
    title: text(value.title, 'title', 80),
    endDate: unixSeconds(value.endDate, 'polymarket.endDate'),
    sources: [...POLYMARKET_SOURCES],
    tolerancePoints: points(value.tolerancePoints, 'tolerancePoints', 20),
    bandPoints: points(value.bandPoints, 'bandPoints', 49),
    formula: text(value.formula, 'formula', 600),
  };
}

const OBSERVATION_KEYS = ['observedAt', 'sourceObservedAt', 'inputRateMicros', 'outputRateMicros', 'gpuHourlyMicros'] as const;

function parseGpuQuotes(value: unknown): GpuQuote[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 16) throw new TypeError('gpuQuotes must be a non-empty array');
  return value.map((q, i) => {
    if (!isRecord(q) || typeof q.source !== 'string' || q.source.length === 0 || q.source.length > 64) {
      throw new TypeError(`gpuQuotes[${i}].source invalid`);
    }
    return { source: q.source, micros: intString(q.micros, `gpuQuotes[${i}].micros`, true) };
  });
}

export function parseObservation(value: unknown): IndexObservation {
  if (!isRecord(value)) throw new TypeError('observation must be an object');
  expectKeys(value, 'gpuQuotes' in value ? [...OBSERVATION_KEYS, 'gpuQuotes'] : OBSERVATION_KEYS);
  return {
    ...('gpuQuotes' in value ? { gpuQuotes: parseGpuQuotes(value.gpuQuotes) } : {}),
    observedAt: unixSeconds(value.observedAt, 'observedAt'),
    sourceObservedAt: unixSeconds(value.sourceObservedAt, 'sourceObservedAt'),
    inputRateMicros: intString(value.inputRateMicros, 'inputRateMicros', true),
    outputRateMicros: intString(value.outputRateMicros, 'outputRateMicros', true),
    gpuHourlyMicros: intString(value.gpuHourlyMicros, 'gpuHourlyMicros', true),
  };
}

/** Deterministic canonical JSON: object keys sorted recursively, arrays in
 * order, integers only — floats, non-finite numbers and unsupported values
 * (undefined, bigint, functions, symbols) are rejected. */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isSafeInteger(value)) throw new TypeError('canonical JSON supports safe integers only');
      return String(value);
    case 'string':
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) {
        return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
      }
      const entries = Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => {
          const item = (value as Record<string, unknown>)[key];
          if (item === undefined) throw new TypeError('canonical JSON does not support undefined');
          return `${JSON.stringify(key)}:${canonicalJson(item)}`;
        });
      return `{${entries.join(',')}}`;
    }
    default:
      throw new TypeError(`canonical JSON does not support ${typeof value}`);
  }
}

function hashCanonical(document: unknown): `0x${string}` {
  return keccak256(stringToHex(canonicalJson(document)));
}

export function manifestDigest(m: BenchmarkManifest): `0x${string}` {
  return hashCanonical(m);
}

function weightedLlmCost(inputRateMicros: bigint, outputRateMicros: bigint): bigint {
  return inputRateMicros * 1000n + outputRateMicros * 500n;
}

export function llmPercentOf(manifest: BenchmarkManifest): number {
  if (manifest.v === 3) return 0;
  return manifest.v === 2 ? manifest.llmPercent ?? 60 : 60;
}

export function computeIndexE6(manifest: BenchmarkManifest, obs: IndexObservation): string {
  const llm = weightedLlmCost(BigInt(obs.inputRateMicros), BigInt(obs.outputRateMicros));
  const llmBase = weightedLlmCost(BigInt(manifest.baselineInputRateMicros), BigInt(manifest.baselineOutputRateMicros));
  const gpu = BigInt(obs.gpuHourlyMicros);
  const gpuBase = BigInt(manifest.baselineGpuHourlyMicros);
  const l = BigInt(llmPercentOf(manifest));
  const numerator = 100_000_000n * (l * llm * gpuBase + (100n - l) * gpu * llmBase);
  const denominator = 100n * llmBase * gpuBase;
  return (numerator / denominator).toString();
}

export function llmWeightedNumerator(manifest: BenchmarkManifest, obs: IndexObservation): string {
  const llm = weightedLlmCost(BigInt(obs.inputRateMicros), BigInt(obs.outputRateMicros));
  const llmBase = weightedLlmCost(BigInt(manifest.baselineInputRateMicros), BigInt(manifest.baselineOutputRateMicros));
  const gpu = BigInt(obs.gpuHourlyMicros);
  const gpuBase = BigInt(manifest.baselineGpuHourlyMicros);
  const l = BigInt(llmPercentOf(manifest));
  return (l * llm * gpuBase + (100n - l) * gpu * llmBase).toString();
}

/** Plain-language name of what a v3 manifest prices. */
export function underlyingLabel(manifest: BenchmarkManifest): string {
  if (manifest.underlying === POLYMARKET_KIND) return `Polymarket: ${manifest.polymarket!.title} ${manifest.polymarket!.outcome.toUpperCase()}`;
  return UNDERLYINGS[manifest.underlying as SpotUnderlying].label;
}

export function underlyingUnits(manifest: BenchmarkManifest): string {
  return manifest.underlying === POLYMARKET_KIND ? POLYMARKET_SPEC.units : UNDERLYINGS[manifest.underlying as SpotUnderlying].units;
}

/** v3 evidence: the price leg is named for what it is, never as a GPU or LLM field. */
function spotEvidence(manifest: BenchmarkManifest, obs: IndexObservation, indexE6: string) {
  const underlying = manifest.underlying as ManifestUnderlying;
  return {
    v: 1,
    seriesId: manifest.seriesId,
    mode: manifest.mode,
    underlying,
    // Plain-language name of what is priced, e.g. "PAXG/USD, tokenized gold, a proxy for the gold price".
    underlyingLabel: underlyingLabel(manifest),
    ...(manifest.polymarket ? { polymarket: { slug: manifest.polymarket.slug, tokenId: manifest.polymarket.tokenId, outcome: manifest.polymarket.outcome } } : {}),
    observation: {
      observedAt: obs.observedAt,
      sourceObservedAt: obs.sourceObservedAt,
      priceMicros: obs.gpuHourlyMicros,
      ...(obs.gpuQuotes ? { quotes: obs.gpuQuotes } : {}),
    },
    sources: { price: { url: manifest.gpuSource, sku: manifest.gpuSku, units: underlyingUnits(manifest) } },
    baselinePriceMicros: manifest.baselineGpuHourlyMicros,
    indexE6,
    retrieval: obs.gpuQuotes ? 'public-api-median' : 'operator-recorded',
  };
}

export function createSnapshot(manifest: BenchmarkManifest, obs: IndexObservation, now: number): BenchmarkSnapshot {
  if (!Number.isSafeInteger(now) || now <= 0) throw new TypeError('now must be a positive safe-integer unix timestamp');
  if (obs.observedAt > now) throw new TypeError('observedAt must not be in the future');
  if (now - obs.observedAt > manifest.maxAgeSeconds) {
    throw new TypeError('observation is stale relative to maxAgeSeconds');
  }
  if (manifest.mode === 'live') {
    // Live means operator-recorded at observation time: the source reading and
    // the observation must both be fresh and consistently ordered.
    if (!(obs.sourceObservedAt <= obs.observedAt)) {
      throw new TypeError('live mode requires sourceObservedAt <= observedAt');
    }
    if (now - obs.sourceObservedAt > manifest.maxAgeSeconds) {
      throw new TypeError('live source reading is stale relative to maxAgeSeconds');
    }
  } else {
    // Replay is a backtest-style run over historical source data: the source
    // reading must strictly precede the observation, but the run itself must
    // still be fresh relative to now.
    if (!(obs.sourceObservedAt < obs.observedAt)) {
      throw new TypeError('replay mode requires sourceObservedAt < observedAt');
    }
  }

  const indexE6 = computeIndexE6(manifest, obs);
  const evidenceDocument = manifest.v === 3 ? spotEvidence(manifest, obs, indexE6) : {
    v: 1,
    seriesId: manifest.seriesId,
    mode: manifest.mode,
    observation: {
      observedAt: obs.observedAt,
      sourceObservedAt: obs.sourceObservedAt,
      inputRateMicros: obs.inputRateMicros,
      outputRateMicros: obs.outputRateMicros,
      gpuHourlyMicros: obs.gpuHourlyMicros,
      ...(obs.gpuQuotes ? { gpuQuotes: obs.gpuQuotes } : {}),
    },
    sources: {
      llm: { url: manifest.llmSource, sku: manifest.modelSku, units: 'micro-usd-per-million-tokens' },
      gpu: { url: manifest.gpuSource, sku: manifest.gpuSku, units: 'micro-usd-per-hour' },
    },
    weights: { inputTokens: manifest.inputTokens, outputTokens: manifest.outputTokens, llmPercent: llmPercentOf(manifest), gpuPercent: 100 - llmPercentOf(manifest) },
    llmWeightedNumerator: llmWeightedNumerator(manifest, obs),
    indexE6,
    retrieval: obs.gpuQuotes ? 'public-api-median' : 'operator-recorded',
  };
  const canonicalSnapshot = canonicalJson(evidenceDocument);
  return {
    v: 1,
    seriesId: manifest.seriesId,
    mode: manifest.mode,
    manifestHash: manifestDigest(manifest),
    evidenceHash: keccak256(stringToHex(canonicalSnapshot)),
    observedAt: obs.observedAt,
    sourceObservedAt: obs.sourceObservedAt,
    indexE6,
    canonicalSnapshot,
  };
}
