/**
 * Settlement keeper: settles every registered market once it expires, so no
 * market strands collateral after its settlement deadline.
 *
 *   tsx src/cli/keeper.ts [--once] [--interval 30] [--feed 60]
 *
 * HedgentMarketV3 markets: after expiry the quorum signs the anchored observation (every publisher key in the env that is in the
 * market's quorum), the keeper relays `settle` from the relayer account, and after the settlement deadline it calls `voidMarket()`.
 *
 * Live-feed series (H100 GPU-only, every v3 spot kind: HBAR, BTC, ETH, gold/PAXG, and Polymarket odds): while open, the live composite
 * is re-anchored whenever it changes (checked every --feed seconds, heartbeat every 5 min),
 * and settlement uses a fresh live reading.
 *
 * Other series settle on READING_FILE (JSON {inputRateMicros, outputRateMicros,
 * gpuHourlyMicros, sourceObservedAt}) when set — the operator's latest recorded
 * price — otherwise the series' latest anchored rates carried forward. Each
 * settle goes through the same reserve → sign → reconcile path as
 * `market settle`, run as a child process.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createH100Feed } from '../benchmark/gpu-feed.js';
import { createSpotFeed, spotSourcesFor } from '../benchmark/spot-feed.js';
import { createPolymarketFeed } from '../benchmark/polymarket.js';
import type { UnderlyingKind } from '../benchmark/underlyings.js';
import type { BenchmarkManifest, IndexObservation } from '../benchmark/index.js';
import { PublishError, publishSnapshot } from '../benchmark/publish.js';
import { latestAnchoredSnapshot, readManifest } from '../benchmark/store.js';
import { resolvePublicOrigin } from '../config.js';
import { readAction } from '../agent/store.js';
import { isRecord } from '../lib/guards.js';
import { listMarkets, type MarketRecord } from '../market/store.js';
import { fail, nowSeconds, openOperatorDb, requiredEnv } from './common.js';

const MARKET_CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'market.ts');
const TSX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../node_modules/.bin/tsx');
const EXPIRY_GRACE_SECONDS = 5;
const FEED_HEARTBEAT_SECONDS = 300;

type Rates = Pick<IndexObservation, 'inputRateMicros' | 'outputRateMicros' | 'gpuHourlyMicros' | 'sourceObservedAt' | 'gpuQuotes'>;

const isGpuOnly = (m: BenchmarkManifest) => m.v === 2 && m.llmPercent === 0;
const isLiveFeed = (m: BenchmarkManifest) => isGpuOnly(m) || m.v === 3;

// One stateful feed per keeper process: failed sources reuse their last good
// price for 10 minutes and the published value is a 5-minute rolling median.
const readFeed = createH100Feed();
const spotFeeds = new Map<string, ReturnType<typeof createSpotFeed>>();
const polymarketFeeds = new Map<string, ReturnType<typeof createPolymarketFeed>>();

async function liveH100(): Promise<Rates> {
  const gpu = await readFeed();
  return { inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: gpu.gpuHourlyMicros, sourceObservedAt: gpu.observedAt, gpuQuotes: gpu.quotes };
}

/** A v3 spot asset rides in the manifest's price leg (gpuHourlyMicros); the LLM leg is unused. */
async function liveSpot(kind: UnderlyingKind, frozenSku: string): Promise<Rates> {
  // Sources come from the manifest's frozen label, so an older market keeps exactly its four sources.
  const sources = spotSourcesFor(kind, frozenSku);
  const key = `${kind}:${sources.length}`;
  let read = spotFeeds.get(key);
  if (!read) spotFeeds.set(key, (read = createSpotFeed(kind, { sources })));
  const spot = await read();
  return { inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: spot.priceMicros, sourceObservedAt: spot.observedAt, gpuQuotes: spot.quotes };
}

/**
 * A Polymarket series reads the odds of the one market frozen in its manifest (both sources must agree).
 * A closed or pinned market throws here, so settlement is skipped rather than made on a resolved event.
 */
async function livePolymarket(m: BenchmarkManifest): Promise<Rates> {
  const pm = m.polymarket!;
  let read = polymarketFeeds.get(m.seriesId);
  if (!read) polymarketFeeds.set(m.seriesId, (read = createPolymarketFeed({ slug: pm.slug, tokenId: pm.tokenId, outcome: pm.outcome })));
  const r = await read();
  return { inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: r.priceMicros, sourceObservedAt: r.observedAt, gpuQuotes: r.quotes };
}

const liveRates = (m: BenchmarkManifest) => (m.v !== 3 ? liveH100() : m.polymarket ? livePolymarket(m) : liveSpot(m.underlying as UnderlyingKind, m.gpuSku));

async function publishRates(db: DatabaseSync, manifest: BenchmarkManifest, rates: Rates, origin: string) {
  const observedAt = nowSeconds();
  const { snapshot } = await publishSnapshot(db, manifest, {
    ...rates,
    observedAt,
    sourceObservedAt: Math.min(rates.sourceObservedAt, manifest.mode === 'replay' ? observedAt - 1 : observedAt),
  }, process.env, origin);
  return snapshot;
}

/** Re-anchor the live price of an open live-feed (H100 or v3 spot) market when it moved (or on heartbeat). */
async function refreshFeed(db: DatabaseSync, market: MarketRecord, origin: string, feedSeconds: number): Promise<void> {
  const now = nowSeconds();
  if (now >= market.expiry) return;
  const manifest = readManifest(db, market.seriesId);
  if (!manifest || !isLiveFeed(manifest)) return;
  const latest = latestAnchoredSnapshot(db, market.seriesId);
  if (latest && now - latest.observedAt < feedSeconds) return;
  const rates = await liveRates(manifest);
  const last = latest && carriedForward(db, market.seriesId);
  if (last && last.gpuHourlyMicros === rates.gpuHourlyMicros && now - latest.observedAt < FEED_HEARTBEAT_SECONDS) return;
  const snapshot = await publishRates(db, manifest, rates, origin);
  log(`feed ${market.seriesId}`, { indexE6: snapshot.indexE6, gpuHourlyMicros: rates.gpuHourlyMicros });
}

function log(message: string, detail?: unknown) {
  console.log(`[${new Date().toISOString()}] ${message}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`);
}

function readingFromFile(file: string): Rates {
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!isRecord(raw)) throw new Error('READING_FILE must contain a JSON object');
  const { inputRateMicros, outputRateMicros, gpuHourlyMicros, sourceObservedAt } = raw;
  if (typeof inputRateMicros !== 'string' || typeof outputRateMicros !== 'string' || typeof gpuHourlyMicros !== 'string' || typeof sourceObservedAt !== 'number') {
    throw new Error('READING_FILE needs string rates and a numeric sourceObservedAt');
  }
  return { inputRateMicros, outputRateMicros, gpuHourlyMicros, sourceObservedAt };
}

/** Rates last anchored for this series, carried forward to the settlement observation. */
function carriedForward(db: DatabaseSync, seriesId: string): Rates | null {
  const latest = latestAnchoredSnapshot(db, seriesId);
  if (!latest) return null;
  const canon: unknown = JSON.parse(latest.canonicalSnapshot);
  if (!isRecord(canon) || !isRecord(canon.observation)) return null;
  const o = canon.observation;
  return {
    inputRateMicros: String(o.inputRateMicros),
    outputRateMicros: String(o.outputRateMicros),
    // v3 evidence names the price leg `priceMicros`.
    gpuHourlyMicros: String(o.gpuHourlyMicros ?? o.priceMicros),
    sourceObservedAt: Number(o.sourceObservedAt),
  };
}

function runMarketCli(args: string[], market: MarketRecord): { ok: boolean; out: string } {
  const r = spawnSync(TSX, [MARKET_CLI, ...args], {
    env: { ...process.env, HEDGENT_MARKET_ADDRESS: market.address },
    encoding: 'utf8',
  });
  return { ok: r.status === 0, out: (r.status === 0 ? r.stdout : r.stderr).trim().split('\n').pop() ?? '' };
}

/** Void an unsettled v3 market after its deadline, reserving and reconciling like every other market action. */
function voidIfDue(db: DatabaseSync, market: MarketRecord, pendingSettleKey: string | null): void {
  if (pendingSettleKey) {
    // A settle that was broadcast may still have landed: resolve it before deciding to void.
    log(`reconcile ${market.seriesId}`, runMarketCli(['reconcile-action', pendingSettleKey], market).out);
    return;
  }
  const voidKey = `void:${market.seriesId}`;
  const voided = readAction(db, voidKey);
  if (voided?.state === 'CONFIRMED') return;
  if (voided?.state === 'SUBMITTED') {
    log(`reconcile void ${market.seriesId}`, runMarketCli(['reconcile-action', voidKey], market).out);
    return;
  }
  if (voided) return; // RESERVED or REVERTED: needs an operator.
  log(`void ${market.seriesId}`, runMarketCli(['void', market.seriesId], market).out);
}

async function settleIfDue(db: DatabaseSync, market: MarketRecord, origin: string): Promise<void> {
  const now = nowSeconds();
  const actionKey = `settle:${market.seriesId}`;
  const action = readAction(db, actionKey);
  if (action?.state === 'CONFIRMED' || now < market.expiry + EXPIRY_GRACE_SECONDS) return;
  // v3: a missed deadline is not a lock. Anyone may void, so the keeper does: every claim then redeems at $0.50.
  if (market.version === 3 && now > market.settlementDeadline) return voidIfDue(db, market, action?.state === 'SUBMITTED' ? actionKey : null);
  if (now > market.settlementDeadline) {
    if (!action) log('MISSED settlement deadline; collateral is locked by design', { market: market.address });
    return;
  }

  if (action?.state === 'SUBMITTED') {
    // v3: the quorum's signatures are collected inside `market settle`; the relayer account pays gas.
    const r = runMarketCli(['reconcile-action', actionKey], market);
    log(`reconcile ${market.seriesId}`, r.out);
    return;
  }
  if (action) return; // RESERVED or REVERTED: needs an operator, never auto-retried.

  const manifest = readManifest(db, market.seriesId);
  if (!manifest) return log('skip: no manifest', { seriesId: market.seriesId });

  let latest = latestAnchoredSnapshot(db, market.seriesId);
  if (!latest || latest.observedAt < market.expiry) {
    if (now > market.expiry + manifest.observationWindowSeconds) {
      return log('MISSED observation window; settle needs an in-window reading', { seriesId: market.seriesId });
    }
    const rates = isLiveFeed(manifest)
      ? await liveRates(manifest)
      : process.env.READING_FILE ? readingFromFile(process.env.READING_FILE) : carriedForward(db, market.seriesId);
    if (!rates) return log('skip: no reading for settlement', { seriesId: market.seriesId });
    try {
      const snapshot = await publishRates(db, manifest, rates, origin);
      log(`published settlement index ${market.seriesId}`, { indexE6: snapshot.indexE6 });
    } catch (err) {
      return log(`publish failed ${market.seriesId}`, err instanceof PublishError ? err.message : String(err));
    }
    latest = latestAnchoredSnapshot(db, market.seriesId);
  }
  if (!latest) return;
  const r = runMarketCli(['settle', market.seriesId, latest.evidenceHash], market);
  log(`settle ${market.seriesId}`, r.out);
}

async function main(): Promise<void> {
  const env = process.env;
  requiredEnv(env, 'PUBLISHER_PRIVATE_KEY');
  const origin = resolvePublicOrigin(requiredEnv(env, 'HEDGENT_PUBLIC_ORIGIN'));
  const once = process.argv.includes('--once');
  const i = process.argv.indexOf('--interval');
  const intervalMs = (i === -1 ? 30 : Number(process.argv[i + 1])) * 1000;
  const f = process.argv.indexOf('--feed');
  const feedSeconds = f === -1 ? 60 : Number(process.argv[f + 1]);
  const db = openOperatorDb(env);

  for (;;) {
    for (const market of listMarkets(db)) {
      try {
        await refreshFeed(db, market, origin, feedSeconds);
        await settleIfDue(db, market, origin);
      } catch (err) {
        log(`error ${market.seriesId}`, err instanceof Error ? err.message : String(err));
      }
    }
    if (once) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : 'unexpected error'));
