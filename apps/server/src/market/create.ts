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
import { parseManifest, type BenchmarkManifest, type GpuQuote, type ManifestUnderlying, type PolymarketBlock } from '../benchmark/index.js';
import { publishSnapshot } from '../benchmark/publish.js';
import { ERC20_ABI, EXPECTED_COLLATERAL_EVM, HASHIO_RPC_URL, HEDGENT_MARKET_ABI, type MarketVersion } from '../chain/market.js';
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
  /** Contract to deploy: 1 = HedgentMarket (single house maker), 2 = HedgentMarketV2 (permissionless makers). Default 1. */
  contractVersion?: MarketVersion;
}

export interface CreateMarketKeys {
  publisherKey: Hex;
  makerKey: Hex;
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
  if (version !== 1 && version !== 2) throw new Error('contractVersion must be 1 or 2');
  // v2 has no single maker in the constructor: quoters are permissionless.
  const out = execFileSync('forge', [
    'create', '--broadcast', '--rpc-url', HASHIO_RPC_URL, '--chain', '296',
    '--private-key', keys.publisherKey,
    version === 2 ? 'src/HedgentMarketV2.sol:HedgentMarketV2' : 'src/HedgentMarket.sol:HedgentMarket',
    '--constructor-args', USDC, ...(version === 2 ? [] : [maker.account.address]), publisher.account.address,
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
  };
  registerMarket(db, record);
  return { ...record, manifest };
}
