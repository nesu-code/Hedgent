import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { openState, inWriteTransaction, startPayment, markConfirmed, markRunning, completeInference } from '../src/state/db.js';
import { initBenchmarkStore, stageSnapshot, attachSnapshotAnchor } from '../src/benchmark/store.js';
import { createSnapshot, parseManifest } from '../src/benchmark/index.js';
import {
  initHedgeStore,
  readExposureRun,
  recordExposureRun,
  reserveAction,
  recordActionSubmission,
  recordActionConfirmed,
} from '../src/agent/store.js';
import { initMarketStore, registerMarket } from '../src/market/store.js';
import { hedgedUnitsOpen, listKindMarkets, openMarketOfKind, registerRunwayRoutes } from '../src/agent/runway.js';

const now = Math.floor(Date.now() / 1000);
const MARKET = {
  address: '0xC8c0EFF4B450E906165d4d47B76A1d5c097B41A4',
  seriesId: 'hbar-1',
  longToken: '0x0000000000000000000000000000000000B347D3',
  shortToken: '0x0000000000000000000000000000000000B347d4',
  maker: '0xCE39C28277c58e0C4c47Ac77e56797545e1F7A77',
  expiry: now + 3600,
  settlementDeadline: now + 4800,
  lowerE6: '75000000',
  upperE6: '125000000',
  createdAt: 1,
};

function setup() {
  const db = openState(':memory:');
  initBenchmarkStore(db);
  initHedgeStore(db);
  initMarketStore(db);
  registerMarket(db, MARKET);
  const manifest = parseManifest({
    v: 3, underlying: 'hbar-usd', seriesId: MARKET.seriesId, mode: 'live', modelSku: 'unused', llmSource: 'https://example.com/l',
    gpuSku: 'HBAR/USD spot median', gpuSource: 'https://example.com/p', inputTokens: 1000, outputTokens: 500,
    baselineInputRateMicros: '1', baselineOutputRateMicros: '1', baselineGpuHourlyMicros: '49500', expiry: MARKET.expiry,
    observationWindowSeconds: 600, maxAgeSeconds: 1800, lowerE6: MARKET.lowerE6, upperE6: MARKET.upperE6,
  });
  const snap = createSnapshot(manifest, { observedAt: now, sourceObservedAt: now, inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: '49500' }, now);
  stageSnapshot(db, manifest, snap);
  attachSnapshotAnchor(db, snap.evidenceHash, { topicId: '0.0.1', sequence: '1', transactionId: '0.0.1-1-1' });
  return db;
}

function addRun(db: ReturnType<typeof openState>, n: number, state: string, side: string, units: number | null, totalMicros: number | null) {
  const tx = `0.0.7162784-1699564800-00000000${n}`;
  inWriteTransaction(db, () => {
    startPayment(db, { txId: tx, kind: 'inference', resourceId: `job-${n}`, payer: '0.0.7326075', payee: '0.0.8011510', amountMicros: 250_000n });
  });
  markConfirmed(db, tx, `1699564800.00000000${n}`);
  markRunning(db, tx);
  completeInference(db, tx, 10, 20, 1_700_000_000);
  db.prepare(
    `INSERT INTO hedge_runs (payment_tx, job_id, series_id, evidence_hash, manifest_hash, market_address, taker, maker, state, side, reason, units, total_micros, tx_hash, decision_anchor_json, created_at)
     VALUES (?, ?, ?, 'e', 'm', ?, 't', 'k', ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(tx, `job-${n}`, MARKET.seriesId, MARKET.address, state, side, `reason ${n}`, units, totalMicros, state === 'FILLED' ? `0x${'a'.repeat(64)}` : null, '{"topicId":"0.0.55","sequence":"3"}', 1000 + n);
}

function profileFile(entries: unknown) {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'runway-')), 'exposures.json');
  writeFileSync(file, JSON.stringify(entries));
  return file;
}

const GOOD = { id: 'hbar-gas', label: 'HBAR gas float', valueUsd: 1000, hurtsWhen: 'up', hedgeRatioPct: 50, kind: 'hbar-usd' };

async function get(db: ReturnType<typeof openState>, env: NodeJS.ProcessEnv) {
  const app = new Hono();
  registerRunwayRoutes(app, db, env);
  return app.request('/v1/runway');
}

test('no profile file: configured false with the empty contract', async () => {
  const res = await get(setup(), { HEDGENT_EXPOSURES_FILE: path.join(tmpdir(), 'does-not-exist-exposures.json') });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { profile: { configured: false }, exposures: [], totals: { exposureUsd: 0, hedgedPct: 0, spentUsd: 0, paidOutUsd: null } });
});

test('invalid profile file is a 500, not a silent empty view', async () => {
  const res = await get(setup(), { HEDGENT_EXPOSURES_FILE: profileFile([{ id: 'x' }]) });
  assert.equal(res.status, 500);
});

test('configured, nothing hedged yet: target from the band, no scenario, no paid out', async () => {
  const res = await get(setup(), { HEDGENT_EXPOSURES_FILE: profileFile([GOOD]) });
  const body = (await res.json()) as { exposures: Record<string, unknown>[]; totals: unknown };
  assert.deepEqual(body.exposures[0], {
    ...GOOD,
    side: 'LONG',
    market: { address: MARKET.address.toLowerCase(), seriesId: 'hbar-1', status: 'open' },
    targetUnits: 250,
    hedgedUnits: 0,
    coveragePct: 0,
    spentMicros: '0',
    paidOutMicros: null,
    lastDecision: null,
    scenario: null,
  });
  assert.deepEqual(body.totals, { exposureUsd: 1000, hedgedPct: 0, spentUsd: 0, paidOutUsd: null });
});

test('aggregates FILLED/SUBMITTED runs, confirmed redeems and the latest decision', async () => {
  const db = setup();
  addRun(db, 1, 'FILLED', 'LONG', 100, 60_000);
  addRun(db, 2, 'REJECTED', 'LONG', null, null); // never counted
  addRun(db, 3, 'HOLD', 'HOLD', null, null);
  addRun(db, 4, 'SUBMITTED', 'LONG', 50, 30_000);
  reserveAction(db, 'redeem:job-1', 'redeem', '{}');
  recordActionSubmission(db, 'redeem:job-1', `0x${'b'.repeat(64)}`, 1);
  recordActionConfirmed(db, 'redeem:job-1', JSON.stringify({ side: 0, units: '100', payoutMicros: '30000' }));

  const body = (await (await get(db, { HEDGENT_EXPOSURES_FILE: profileFile([GOOD]) })).json()) as { exposures: Record<string, unknown>[]; totals: unknown };
  const e = body.exposures[0]!;
  assert.equal(e.hedgedUnits, 150);
  assert.equal(e.coveragePct, 60);
  assert.equal(e.spentMicros, '90000');
  assert.equal(e.paidOutMicros, '30000');
  assert.deepEqual(e.lastDecision, { side: 'LONG', reason: 'reason 4', at: 1004, hcsUrl: 'https://hashscan.io/testnet/topic/0.0.55', txUrl: null });
  // index 100 -> 110: LONG claim 0.5 -> 0.7, +$0.2 x 150 = $30 against a $100 loss.
  assert.deepEqual(e.scenario, { label: 'Simulation, not a result', shiftPct: 10, exposureChangeUsd: -100, hedgePayoutUsd: 30, netUsd: -70 });
  assert.deepEqual(body.totals, { exposureUsd: 1000, hedgedPct: 30, spentUsd: 0.09, paidOutUsd: 0.03 });

  assert.equal(hedgedUnitsOpen(db, 'hbar-usd', listKindMarkets(db)), 150);
  assert.equal(hedgedUnitsOpen(db, 'gpu', listKindMarkets(db)), 0);
});

test('a profile whose kind has no open market reports market null and zero target', async () => {
  const body = (await (await get(setup(), { HEDGENT_EXPOSURES_FILE: profileFile([{ ...GOOD, id: 'g', kind: 'gpu' }]) })).json()) as { exposures: Record<string, unknown>[] };
  assert.equal(body.exposures[0]!.market, null);
  assert.equal(body.exposures[0]!.targetUnits, 0);
  assert.equal(body.exposures[0]!.scenario, null);
});

test('exposure link: first write wins, so an approved rerun keeps its cap', () => {
  const db = setup();
  recordExposureRun(db, 'job-1', { exposureId: 'hbar-gas', side: 'LONG', targetUnits: 40 });
  recordExposureRun(db, 'job-1', { exposureId: 'other', side: 'SHORT', targetUnits: 999 });
  assert.deepEqual(readExposureRun(db, 'job-1'), { exposureId: 'hbar-gas', side: 'LONG', targetUnits: 40 });
  assert.equal(readExposureRun(db, 'job-2'), null);
});

test('a polymarket exposure matches only the market with its slug, not any open polymarket market', () => {
  const db = openState(':memory:');
  initBenchmarkStore(db);
  initHedgeStore(db);
  initMarketStore(db);
  const mk = (n: number, slug: string) => {
    const rec = { ...MARKET, address: `0xC8c0EFF4B450E906165d4d47B76A1d5c097B41A${n}`, seriesId: `pm-${n}`, expiry: now + 3600 * n, settlementDeadline: now + 3600 * n + 1200, lowerE6: '50000000', upperE6: '150000000' };
    registerMarket(db, rec);
    const manifest = parseManifest({
      v: 3, underlying: 'polymarket', seriesId: rec.seriesId, mode: 'live', modelSku: 'unused', llmSource: 'https://example.com/l',
      gpuSku: 'Polymarket odds', gpuSource: 'https://gamma-api.polymarket.com/markets', inputTokens: 1000, outputTokens: 500,
      baselineInputRateMicros: '1', baselineOutputRateMicros: '1', baselineGpuHourlyMicros: '400000', expiry: rec.expiry,
      observationWindowSeconds: 600, maxAgeSeconds: 1800, lowerE6: rec.lowerE6, upperE6: rec.upperE6,
      polymarket: { slug, tokenId: String(n), outcome: 'Yes', title: slug, endDate: now + 10 ** 7, sources: ['gamma-outcomePrices', 'clob-midpoint'], tolerancePoints: 3, bandPoints: 20, formula: 'f' },
    });
    const snap = createSnapshot(manifest, { observedAt: now, sourceObservedAt: now, inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: '400000' }, now);
    stageSnapshot(db, manifest, snap);
    attachSnapshotAnchor(db, snap.evidenceHash, { topicId: '0.0.1', sequence: String(n), transactionId: `0.0.1-1-${n}` });
  };
  mk(1, 'first-market');
  mk(2, 'second-market');
  const markets = listKindMarkets(db, now);
  assert.deepEqual(markets.map((m) => m.kind).sort(), ['polymarket:first-market', 'polymarket:second-market']);
  assert.equal(openMarketOfKind(markets, 'polymarket:second-market')?.record.seriesId, 'pm-2');
  assert.equal(openMarketOfKind(markets, 'polymarket'), null);
});
