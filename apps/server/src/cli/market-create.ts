/**
 * Operator CLI: create and list a tradable market.
 *
 *   tsx src/cli/market-create.ts --kind h100 [--duration 300] [--band 25] [--pairs 5] [--series <id>] [--settle-window 1200]
 *   tsx src/cli/market-create.ts --kind btc|eth|gold|hbar|sauce|usdt-peg|usdc-peg|usd-idr [--duration 300] [--band <pct>] [--pairs 5] [--series <id>] [--settle-window 1200]
 *   Tail (long-shot) band: add --band-lower-pct 98 --band-upper-pct 140 (Rises pays from 98% to 140% of the opening price; replaces --band).
 *   Threshold ("above $X at expiry?"): --kind btc --threshold 44000 [--threshold-width-pct 0.5] [--force]; the strike is the baseline
 *   (index 100) and the band is 100 +/- width. A strike more than 15% from spot is refused without --force.
 *   tsx src/cli/market-create.ts --kind polymarket --pm-slug <slug> [--outcome Yes] [--band 20] [--duration 300] [--pairs 5] [--series <id>] [--settle-window 1200]
 *   tsx src/cli/market-create.ts --kind llm  [--duration 300] [--band 20] [--pairs 5] [--series <id>]
 *                                [--mode replay|live] [--in 75000] [--out 250000] [--gpu 1000000] [--source-at <unix>]
 *
 * Any command also takes --contract-version 1|2|3 (default 1). 2 deploys HedgentMarketV2, where any
 * account may quote; the house maker key still seeds inventory and quotes as one maker among many.
 * 3 deploys HedgentMarketV3 (v2's book plus a publisher quorum, voidMarket and a taker fee) and also takes
 *   --publishers <n> --threshold <m> --fee-bps <b> (0..100) --settle-window <seconds>
 * Publisher addresses are derived from PUBLISHER_PRIVATE_KEY, PUBLISHER2_PRIVATE_KEY, PUBLISHER3_PRIVATE_KEY (in that order).
 * The fee recipient defaults to the house maker account. Publishers only sign off-chain; no gas.
 *
 * The opening reading becomes the series baseline, so every market opens at
 * index 100.
 * - h100: GPU-only index on the live H100 SXM composite (median of four public
 *   provider APIs). The keeper republishes it while the market is open.
 * - btc, eth, hbar, gold: spot USD price, median of public exchange APIs (Coinbase, Kraken, Binance, CoinGecko, plus Hyperliquid except usdt-peg)
 *   (registry in benchmark/underlyings.ts). hbar is a rough proxy for an agent's
 *   gas exposure; gold is PAXG/USD, tokenized gold, a proxy for the gold price.
 * - usd-idr: rupiah per US dollar (price in IDR, not USD): median of open.er-api, Frankfurter (ECB), Coinbase FX and
 *   Indodax USDT/IDR, 3-of-4 with a 2% outlier cut; two sources are daily, two live. Rises = rupiah weaker.
 *   Suggested: --band-lower-pct 95 --band-upper-pct 111 (about Rp 17,500 to 20,400 around 18,400).
 * - polymarket: the live odds (YES price) of one Polymarket market, two sources (Gamma and CLOB) that must
 *   agree; --band is in probability points (default 20, clipped to stay inside 1%..99%). Settles on the
 *   odds at expiry, not on the final outcome. Refused if Polymarket ends before our expiry + settle window.
 * - llm: the classic 60/40 blend. Defaults are the TokenRouter z-ai/glm-5.3-flash
 *   effective price recorded on 2026-12-06; there is no live GPU feed for this
 *   kind, so its GPU leg is held at baseline and labeled as such.
 */
import type { Hex } from 'viem';
import { resolvePublicOrigin } from '../config.js';
import { readH100 } from '../benchmark/gpu-feed.js';
import { currentSpotSources, readSpot } from '../benchmark/spot-feed.js';
import { lookupPolymarket, readPolymarket } from '../benchmark/polymarket.js';
import { buildPolymarketSpec, validatePolymarketArgs } from '../market/polymarket-spec.js';
import { KIND_ALIASES, UNDERLYINGS } from '../benchmark/underlyings.js';
import { risesFairAt, tailBand, thresholdSpec } from '../market/shapes.js';
import { bandAround, createMarket, type CreateMarketInput } from '../market/create.js';
import { publisherKeysFromEnv } from '../market/observation.js';
import { fail, openOperatorDb, requiredEnv } from './common.js';

const DEFAULT_READING = { input: '75000', output: '250000', gpu: '1000000', sourceAt: 1796493691 };

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

function numFlag(name: string): number | undefined {
  const raw = flag(name);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!raw.trim() || !Number.isFinite(n)) fail(`--${name} must be a number`);
  return n;
}

function intFlag(name: string, fallback: number): number {
  const raw = flag(name);
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) fail(`--${name} must be a non-negative integer`);
  return Number(raw);
}

async function main(): Promise<void> {
  const env = process.env;
  const duration = intFlag('duration', 300);
  if (duration < 120) fail('--duration must be at least 120 seconds (deploy + inventory take ~1 minute)');
  const kind = flag('kind') ?? 'h100';
  const spotKind = KIND_ALIASES[kind];
  if (kind !== 'h100' && kind !== 'llm' && kind !== 'polymarket' && !spotKind) fail(`--kind must be h100, llm, polymarket or ${Object.keys(KIND_ALIASES).join(', ')}`);
  const seriesId = flag('series') ?? `${kind}-${Math.floor(Date.now() / 1000)}`;
  // Time after expiry in which the keeper must settle; longer markets deserve a longer safety margin.
  const settleWindowSeconds = intFlag('settle-window', duration >= 86_400 ? 86_400 : 1200);
  // Default stays 1 (single house maker) until the owner flips it; 2 = permissionless makers.
  const contractVersion = intFlag('contract-version', 1);
  if (contractVersion !== 1 && contractVersion !== 2 && contractVersion !== 3) fail('--contract-version must be 1, 2 or 3');
  if (flag('settle-window') !== undefined && (settleWindowSeconds < 60 || settleWindowSeconds > 86_400 * 7)) fail('--settle-window must be 60..604800 seconds');
  // v3: M-of-N publisher quorum (keys from PUBLISHER_PRIVATE_KEY, PUBLISHER2_PRIVATE_KEY, PUBLISHER3_PRIVATE_KEY) and a taker fee.
  const publisherCount = intFlag('publishers', 1);
  const quorum = contractVersion === 3
    ? { publishers: publisherCount, threshold: intFlag('threshold', publisherCount > 1 ? 2 : 1), feeBps: intFlag('fee-bps', 0) }
    : undefined;
  if (contractVersion !== 3 && (flag('publishers') || flag('threshold') || flag('fee-bps'))) fail('--publishers, --threshold and --fee-bps need --contract-version 3');
  if (quorum && (quorum.publishers < 1 || quorum.publishers > 7 || quorum.threshold < 1 || quorum.threshold > quorum.publishers || quorum.feeBps > 100)) {
    fail('need 1 <= publishers <= 7, 1 <= threshold <= publishers, 0 <= fee-bps <= 100');
  }
  const base = { seriesId, durationSeconds: duration, makerPairs: BigInt(intFlag('pairs', 5)), settleWindowSeconds, contractVersion: contractVersion as 1 | 2 | 3, ...(quorum ? { quorum } : {}) };

  let spec: CreateMarketInput;
  if (kind === 'h100') {
    const gpu = await readH100();
    console.error(`market-create: H100 composite ${gpu.gpuHourlyMicros} micro-USD/h from ${gpu.quotes.map((q) => q.source).join(', ')}`);
    spec = {
      ...base,
      ...bandAround(intFlag('band', 25)),
      llmPercent: 0,
      reading: { inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: gpu.gpuHourlyMicros, sourceObservedAt: gpu.observedAt, gpuQuotes: gpu.quotes },
      labels: {
        mode: 'live',
        modelSku: 'unused (0% LLM weight)',
        llmSource: 'https://github.com/nesu-code/Hedgent',
        gpuSku: 'H100 SXM per GPU-hour: 5-min rolling median of Vast.ai, RunPod, Verda, Shadeform',
        gpuSource: 'https://console.vast.ai/',
      },
    };
  } else if (kind === 'polymarket') {
    const args = {
      slug: flag('pm-slug'), outcome: flag('outcome'), bandPoints: flag('band') === undefined ? undefined : intFlag('band', 20),
      durationSeconds: duration, settleWindowSeconds, now: Math.floor(Date.now() / 1000),
    };
    try {
      const { slug, outcome } = validatePolymarketArgs(args);
      const market = await lookupPolymarket(slug, outcome);
      const reading = await readPolymarket({ slug, tokenId: market.tokenId, outcome });
      console.error(`market-create: Polymarket ${slug} ${outcome} odds ${Number(reading.priceMicros) / 10_000}% from ${reading.quotes.map((q) => q.source).join(', ')}; ends ${market.endDate}`);
      spec = { ...base, ...buildPolymarketSpec(args, market, reading) };
    } catch (err) {
      fail(err instanceof Error ? err.message : 'polymarket market could not be built');
    }
  } else if (spotKind) {
    const u = UNDERLYINGS[spotKind];
    const spot = await readSpot(spotKind, fetch, currentSpotSources(spotKind));
    console.error(`market-create: ${u.label} composite ${spot.priceMicros} ${u.units} from ${spot.quotes.map((q) => q.source).join(', ')}`);
    const threshold = numFlag('threshold');
    const lowerPct = numFlag('band-lower-pct');
    const upperPct = numFlag('band-upper-pct');
    if ((lowerPct === undefined) !== (upperPct === undefined)) fail('--band-lower-pct and --band-upper-pct go together');
    if (threshold !== undefined && (lowerPct !== undefined || flag('band') !== undefined)) fail('--threshold sets its own band (--threshold-width-pct); do not combine it with --band or --band-lower-pct');
    if (threshold === undefined && flag('threshold-width-pct') !== undefined) fail('--threshold-width-pct needs --threshold');
    if (lowerPct !== undefined && flag('band') !== undefined) fail('use either --band or --band-lower-pct/--band-upper-pct');
    let shape: Pick<CreateMarketInput, 'lowerE6' | 'upperE6' | 'threshold'>;
    try {
      if (threshold !== undefined) {
        const t = thresholdSpec(threshold, BigInt(spot.priceMicros), { minUsd: u.minUsd, maxUsd: u.maxUsd }, { widthPct: numFlag('threshold-width-pct'), force: process.argv.includes('--force') });
        shape = { lowerE6: t.lowerE6, upperE6: t.upperE6, threshold: { strikeMicros: t.strikeMicros } };
        const fair = risesFairAt(t.openingIndexE6, t.lowerE6, t.upperE6);
        console.error(`market-create: threshold ${u.label} above ${threshold}; spot ${Number(spot.priceMicros) / 1e6} is ${t.distancePct.toFixed(2)}% ${t.distancePct >= 0 ? 'below' : 'above'} the strike; opens at index ${Number(t.openingIndexE6) / 1e6}, Yes fair $${fair.toFixed(4)}, No fair $${(1 - fair).toFixed(4)}`);
      } else if (lowerPct !== undefined && upperPct !== undefined) {
        const t = tailBand(lowerPct, upperPct);
        shape = { lowerE6: t.lowerE6, upperE6: t.upperE6 };
        console.error(`market-create: tail band ${lowerPct}-${upperPct}; Rises fair $${t.risesFair.toFixed(4)}, cheap side ${t.cheapSide} up to ${t.cheapMultiple.toFixed(1)}x`);
      } else {
        shape = bandAround(intFlag('band', u.defaultBandPct));
      }
    } catch (err) {
      fail(err instanceof Error ? err.message : 'market shape rejected');
    }
    spec = {
      ...base,
      ...shape,
      underlying: spotKind,
      // The v3 price leg rides in gpuHourlyMicros; the LLM leg is unused.
      reading: { inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: spot.priceMicros, sourceObservedAt: spot.observedAt, gpuQuotes: spot.quotes },
      labels: {
        mode: 'live',
        modelSku: 'unused (single-asset index)',
        llmSource: 'https://github.com/nesu-code/Hedgent',
        gpuSku: u.sku,
        gpuSource: u.sourceUrl,
      },
    };
  } else {
    const mode = flag('mode') ?? 'replay';
    if (mode !== 'live' && mode !== 'replay') fail('--mode must be live or replay');
    spec = {
      ...base,
      ...bandAround(intFlag('band', 20)),
      reading: {
        inputRateMicros: flag('in') ?? DEFAULT_READING.input,
        outputRateMicros: flag('out') ?? DEFAULT_READING.output,
        gpuHourlyMicros: flag('gpu') ?? DEFAULT_READING.gpu,
        sourceObservedAt: intFlag('source-at', DEFAULT_READING.sourceAt),
      },
      labels: {
        mode,
        modelSku: 'TokenRouter z-ai/glm-5.3-flash effective price (operator-recorded)',
        llmSource: 'https://www.tokenrouter.com/models/z-ai/glm-5.3-flash/',
        gpuSku: 'GPU leg held at baseline (no live GPU feed)',
        gpuSource: 'https://github.com/nesu-code/Hedgent',
      },
    };
  }

  const market = await createMarket(
    openOperatorDb(env),
    env,
    resolvePublicOrigin(requiredEnv(env, 'HEDGENT_PUBLIC_ORIGIN')),
    { publisherKey: requiredEnv(env, 'PUBLISHER_PRIVATE_KEY') as Hex, makerKey: requiredEnv(env, 'MAKER_PRIVATE_KEY') as Hex, publisherKeys: publisherKeysFromEnv(env) },
    spec,
    (step, detail) => console.error(`market-create: ${step} ${detail === undefined ? '' : JSON.stringify(detail)}`),
  );
  console.log(JSON.stringify({ address: market.address, seriesId: market.seriesId, expiry: market.expiry, settlementDeadline: market.settlementDeadline, version: market.version }));
}

main().catch((err) => fail(err instanceof Error ? err.message : 'unexpected error'));
