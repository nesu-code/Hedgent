/**
 * Create a tradable market end to end: deploy, provision HTS claims, freeze
 * the benchmark manifest, anchor the opening index, seed maker inventory, and
 * register it so the public app lists it.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { parseAbi, parseEther, type Address, type Hex } from 'viem';
import { parseManifest, type BenchmarkManifest, type QuorumBlock, type GpuQuote, type ManifestUnderlying, type PolymarketBlock } from '../benchmark/index.js';
import { publishSnapshot } from '../benchmark/publish.js';
import { ERC20_ABI, EXPECTED_COLLATERAL_EVM, HASHIO_RPC_URL, HEDGENT_MARKET_ABI, hasOrderBook, type MarketVersion } from '../chain/market.js';
import { addressOfKey } from './observation.js';
import { chainNow, rpc, signer, write } from '../chain/rpc.js';
import { registerMarket, type MarketRecord } from './store.js';

const CONTRACTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../contracts');
const USDC = EXPECTED_COLLATERAL_EVM as Address;
const ADMIN_ABI = parseAbi(['function mintPair(uint256 units)', 'function provisionClaims() payable']);

/** One operator-recorded price reading; it becomes the series baseline (index 100). */
export interface Reading {
  inputRateMicros: string;
  outputRateMicros: string;
  gpuHourlyMicros: string;
  sourceObservedAt: number;
  /** Per-provider prices behind a composite GPU reading. */
  gpuQuotes?: GpuQuote[];
}

export interface SeriesLabels {
  mode: 'live' | 'replay';
  modelSku: string;
  llmSource: string;
  gpuSku: string;
  gpuSource: string;
}

export interface CreateMarketInput {
  seriesId: string;
  durationSeconds: number;
  reading: Reading;
  labels: SeriesLabels;
  /** Band around the baseline index of 100, e.g. 80–120. */
  lowerE6: bigint;
  upperE6: bigint;
  makerPairs: bigint;
  /** LLM weight of the index (v2 manifest); 0 = GPU-only. Omit for the classic 60/40 blend. */
  llmPercent?: number;
  /** Single-asset spot index (v3 manifest); the price leg rides in `reading.gpuHourlyMicros`. */
  underlying?: ManifestUnderlying;
  /** Required when `underlying` is 'polymarket': the market the series is frozen to. */
  polymarket?: PolymarketBlock;
  /** Binary-style market: the strike (micro-USD) becomes the manifest baseline instead of the opening reading. */
  threshold?: { strikeMicros: string };
  settleWindowSeconds?: number;
  /** HTS creation is priced in HBAR; unused value is refunded to the publisher. */
  provisionHbar?: string;
  /** Contract to deploy: 1 = HedgentMarket (single house maker), 2 = HedgentMarketV2 (permissionless makers), 3 = HedgentMarketV3 (publisher quorum, void, taker fee). Default 1. */
  contractVersion?: MarketVersion;
  /** v3 only: how many of the supplied publisher keys form the quorum, how many must sign, and the taker fee. */
  quorum?: { publishers: number; threshold: number; feeBps: number; feeRecipient?: string };
}

export interface CreateMarketKeys {
  publisherKey: Hex;
  makerKey: Hex;
  /** v3 only: all publisher keys in env order (the first is `publisherKey`). Only their addresses are used here. */
  publisherKeys?: Hex[];
}

export const BASELINE_INDEX_E6 = 100_000_000n;
const MAX_WINDOW_SECONDS = 86_400;

/** Symmetric band around the baseline, e.g. pct=20 → 80–120. */
export function bandAround(pct: number): { lowerE6: bigint; upperE6: bigint } {
  const offset = (BASELINE_INDEX_E6 * BigInt(Math.round(pct * 100))) / 10_000n;
  return { lowerE6: BASELINE_INDEX_E6 - offset, upperE6: BASELINE_INDEX_E6 + offset };
}

export async function createMarket(
  db: DatabaseSync,
  env: NodeJS.ProcessEnv,
  publicOrigin: string,
  keys: CreateMarketKeys,
  input: CreateMarketInput,
  log: (step: string, detail?: unknown) => void = () => {},
): Promise<MarketRecord & { manifest: BenchmarkManifest }> {
  const publisher = signer(keys.publisherKey);
  const maker = signer(keys.makerKey);
  const settleWindow = input.settleWindowSeconds ?? 1200;

  const expiry = (await chainNow()) + input.durationSeconds;
  const deadline = expiry + settleWindow;
  const version: MarketVersion = input.contractVersion ?? 1;
  if (version !== 1 && version !== 2 && version !== 3) throw new Error('contractVersion must be 1, 2 or 3');
  let quorum: QuorumBlock | undefined;
  if (version === 3) {
    const q = input.quorum ?? { publishers: 1, threshold: 1, feeBps: 0 };
    const all = keys.publisherKeys ?? [keys.publisherKey];
    if (q.publishers < 1 || q.publishers > 7 || all.length < q.publishers) {
      throw new Error(`--publishers ${q.publishers} needs that many publisher keys in the environment (have ${all.length}); see PUBLISHER2_PRIVATE_KEY, PUBLISHER3_PRIVATE_KEY`);
    }
    if (q.threshold < 1 || q.threshold > q.publishers) throw new Error('--threshold must be between 1 and --publishers');
    if (q.feeBps < 0 || q.feeBps > 100) throw new Error('--fee-bps must be between 0 and 100');
    quorum = {
      publishers: all.slice(0, q.publishers).map(addressOfKey),
      threshold: q.threshold,
      feeBps: q.feeBps,
      // The fee goes to an account that already holds the collateral token association: the house maker by default.
      feeRecipient: (q.feeRecipient ?? maker.account.address).toLowerCase(),
    };
  }
  // v2/v3 have no single maker in the constructor: quoters are permissionless.
  const ctor = version === 3 && quorum
    ? [USDC, `[${quorum.publishers.join(',')}]`, String(quorum.threshold), String(quorum.feeBps), quorum.feeRecipient]
    : [USDC, ...(hasOrderBook(version) ? [] : [maker.account.address]), publisher.account.address];
  const out = execFileSync('forge', [
    'create', '--broadcast', '--rpc-url', HASHIO_RPC_URL, '--chain', '296',
    '--private-key', keys.publisherKey,
    version === 3 ? 'src/HedgentMarketV3.sol:HedgentMarketV3' : version === 2 ? 'src/HedgentMarketV2.sol:HedgentMarketV2' : 'src/HedgentMarket.sol:HedgentMarket',
    '--constructor-args', ...ctor,
    String(expiry), String(deadline), input.lowerE6.toString(), input.upperE6.toString(),
  ], { cwd: CONTRACTS_DIR, encoding: 'utf8' });
  const market = /Deployed to:\s*(0x[0-9a-fA-F]{40})/.exec(out)?.[1] as Address | undefined;
  if (!market) throw new Error(`deploy output not understood:\n${out}`);
  log('deployed', { market, expiry, deadline });

  log('provisioned claims', await write(publisher, {
    address: market, abi: ADMIN_ABI, functionName: 'provisionClaims', value: parseEther(input.provisionHbar ?? '80'),
  }));
  const [longToken, shortToken] = await Promise.all([
    rpc.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'longToken' }),
    rpc.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'shortToken' }),
  ]);

  const manifest = parseManifest({
    ...(input.underlying ? { v: 3, underlying: input.underlying, ...(input.polymarket ? { polymarket: input.polymarket } : {}), ...(input.threshold ? { threshold: input.threshold } : {}) }
      : input.llmPercent === undefined ? { v: 1 } : { v: 2, llmPercent: input.llmPercent }),
    seriesId: input.seriesId,
    ...input.labels,
    inputTokens: 1000,
    outputTokens: 500,
    baselineInputRateMicros: input.reading.inputRateMicros,
    baselineOutputRateMicros: input.reading.outputRateMicros,
    // A threshold market is priced against its strike; every other market against the opening reading.
    baselineGpuHourlyMicros: input.threshold?.strikeMicros ?? input.reading.gpuHourlyMicros,
    expiry,
    // Long markets get up to an hour to observe after expiry; the manifest caps both windows at a day.
    observationWindowSeconds: Math.min(settleWindow >= 7200 ? 3600 : 600, settleWindow),
    maxAgeSeconds: Math.min(MAX_WINDOW_SECONDS, Math.max(1800, input.durationSeconds + settleWindow)),
    lowerE6: input.lowerE6.toString(),
    upperE6: input.upperE6.toString(),
    ...(quorum ? { quorum } : {}),
  });
  const now = Math.floor(Date.now() / 1000);
  const { snapshot } = await publishSnapshot(db, manifest, {
    observedAt: now,
    // Replay requires the source strictly before the observation.
    sourceObservedAt: Math.min(input.reading.sourceObservedAt, input.labels.mode === 'replay' ? now - 1 : now),
    inputRateMicros: input.reading.inputRateMicros,
    outputRateMicros: input.reading.outputRateMicros,
    gpuHourlyMicros: input.reading.gpuHourlyMicros,
    ...(input.reading.gpuQuotes ? { gpuQuotes: input.reading.gpuQuotes } : {}),
  }, env, publicOrigin);
  log('opening index', { indexE6: snapshot.indexE6, evidenceHash: snapshot.evidenceHash });

  // Maker inventory: pairs minted up front; claims approved for quoted fills.
  const pairs = input.makerPairs;
  await write(maker, { address: USDC, abi: ERC20_ABI, functionName: 'approve', args: [market, pairs * 1_000_000n] });
  await write(maker, { address: market, abi: ADMIN_ABI, functionName: 'mintPair', args: [pairs] });
  await write(maker, { address: longToken, abi: ERC20_ABI, functionName: 'approve', args: [market, pairs] });
  await write(maker, { address: shortToken, abi: ERC20_ABI, functionName: 'approve', args: [market, pairs] });
  log('maker inventory', { pairs: pairs.toString() });

  const record: MarketRecord = {
    address: market.toLowerCase(),
    seriesId: input.seriesId,
    longToken: longToken.toLowerCase(),
    shortToken: shortToken.toLowerCase(),
    maker: maker.account.address.toLowerCase(),
    expiry,
    settlementDeadline: deadline,
    lowerE6: input.lowerE6.toString(),
    upperE6: input.upperE6.toString(),
    createdAt: now,
    version,
    ...(quorum ? { publishers: quorum.publishers, threshold: quorum.threshold, feeBps: quorum.feeBps, feeRecipient: quorum.feeRecipient } : {}),
  };
  registerMarket(db, record);
  return { ...record, manifest };
}
