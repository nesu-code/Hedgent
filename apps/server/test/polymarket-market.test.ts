import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { openState } from '../src/state/db.js';
import { attachSnapshotAnchor, initBenchmarkStore, stageSnapshot } from '../src/benchmark/store.js';
import { initHedgeStore } from '../src/agent/store.js';
import { initMarketStore, registerMarket, type MarketRecord } from '../src/market/store.js';
import { registerMarketRoutes } from '../src/market/routes.js';
import { computeIndexE6, createSnapshot, manifestDigest, parseManifest } from '../src/benchmark/index.js';
import { POLYMARKET_FORMULA, polymarketBand, POLYMARKET_SOURCES } from '../src/benchmark/polymarket.js';
import { priceDecimals, priceInfo } from '../src/market/price.js';
import { bandWidthIndexPoints, targetUnits } from '../src/agent/exposure.js';
import { longPayoutMicros } from '../src/market/pricing.js';

const P0 = 635_000n; // 63.5% chance at open
const band = polymarketBand(P0);
const NOW = Math.floor(Date.now() / 1000);

const block = {
  slug: 'will-satoshi-move-any-bitcoin-in-2026', tokenId: '111', outcome: 'Yes', title: 'Satoshi moves any Bitcoin in 2026',
  endDate: NOW + 86_400 * 90, sources: [...POLYMARKET_SOURCES], tolerancePoints: 3, bandPoints: 20, formula: POLYMARKET_FORMULA,
};

const input = (over: Record<string, unknown> = {}) => ({
  v: 3, underlying: 'polymarket', polymarket: block, seriesId: 'pm-test', mode: 'live', modelSku: 'unused (single-asset index)',
  llmSource: 'https://example.com/l', gpuSku: 'Polymarket odds', gpuSource: 'https://gamma-api.polymarket.com/markets?slug=x',
  inputTokens: 1000, outputTokens: 500, baselineInputRateMicros: '1', baselineOutputRateMicros: '1',
  baselineGpuHourlyMicros: P0.toString(), expiry: NOW + 3600, observationWindowSeconds: 600, maxAgeSeconds: 1800,
  lowerE6: band.lowerE6.toString(), upperE6: band.upperE6.toString(), ...over,
});

test('manifest freezes the market, sources, tolerance and formula into its hash', () => {
  const m = parseManifest(input());
  assert.equal(m.v, 3);
  assert.equal(m.underlying, 'polymarket');
  assert.deepEqual(m.polymarket, block);
  const h = manifestDigest(m);
  assert.notEqual(manifestDigest(parseManifest(input({ polymarket: { ...block, slug: 'another-market' } }))), h);
  assert.notEqual(manifestDigest(parseManifest(input({ polymarket: { ...block, tokenId: '222' } }))), h);
  assert.notEqual(manifestDigest(parseManifest(input({ polymarket: { ...block, formula: `${POLYMARKET_FORMULA} ` } }))), h);
});

test('manifest rejects a polymarket underlying without, or a spot underlying with, the polymarket block', () => {
  const { polymarket: _drop, ...without } = input();
  assert.throws(() => parseManifest(without), /missing key: polymarket/);
  assert.throws(() => parseManifest(input({ underlying: 'btc-usd' })), /unexpected keys: polymarket/);
  assert.throws(() => parseManifest(input({ polymarket: { ...block, slug: 'Not A Slug!' } })), /slug/);
  assert.throws(() => parseManifest(input({ polymarket: { ...block, tokenId: 'abc' } })), /tokenId/);
  assert.throws(() => parseManifest(input({ polymarket: { ...block, sources: ['gamma-outcomePrices'] } })), /sources/);
  assert.throws(() => parseManifest(input({ polymarket: { ...block, extra: 1 } })), /unexpected keys/);
  assert.throws(() => parseManifest({ ...without, underlying: 'nope' }), /underlying must be one of/);
});

test('index is 100 * p / p0 and the band maps the probability band onto the index scale', () => {
  const m = parseManifest(input());
  const obs = (micros: string) => ({ observedAt: NOW - 5, sourceObservedAt: NOW - 5, inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: micros });
  assert.equal(computeIndexE6(m, obs('635000')), '100000000');
  assert.equal(computeIndexE6(m, obs('317500')), '50000000'); // odds halve -> index 50
  // 63.5% +/- 20 points => 43.5%..83.5%
  assert.equal(band.lowerE6, (100_000_000n * 435_000n) / P0);
  assert.equal(band.upperE6, (100_000_000n * 835_000n) / P0);
  // The engine requires lower < 100 < upper and a positive width; sizing then works on the band width.
  assert.ok(band.lowerE6 < 100_000_000n && band.upperE6 > 100_000_000n);
  const width = bandWidthIndexPoints(band.lowerE6, band.upperE6);
  assert.ok(width > 0 && Math.abs(width - 62.99) < 0.01);
  assert.equal(targetUnits({ valueUsd: 100, hedgeRatioPct: 100 }, width), 62);
  // A fall of the odds to 43.5% pays a Falls (SHORT) claim in full; a rise to 83.5% pays it nothing.
  assert.equal(longPayoutMicros(band.lowerE6, band.lowerE6, band.upperE6), 0n);
  assert.equal(longPayoutMicros(band.upperE6, band.lowerE6, band.upperE6), 1_000_000n);
});

test('evidence names the odds and the market, never GPU or USD fields', () => {
  const m = parseManifest(input());
  const obs = { observedAt: NOW - 5, sourceObservedAt: NOW - 5, inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: '650000',
    gpuQuotes: [{ source: 'gamma', micros: '640000' }, { source: 'clob', micros: '660000' }] };
  const canon = JSON.parse(createSnapshot(m, obs, NOW).canonicalSnapshot);
  assert.equal(canon.underlying, 'polymarket');
  assert.equal(canon.underlyingLabel, 'Polymarket: Satoshi moves any Bitcoin in 2026 YES');
  assert.equal(canon.sources.price.units, 'micro-probability');
  assert.deepEqual(canon.polymarket, { slug: block.slug, tokenId: '111', outcome: 'Yes' });
  assert.equal(canon.observation.priceMicros, '650000');
  assert.equal(canon.retrieval, 'public-api-median');
});

test('priceInfo shows odds as percent: 1 decimal, "% chance" unit', () => {
  assert.equal(priceDecimals('polymarket', 0.635), 1);
  const info = priceInfo('polymarket', 'Polymarket: X YES', '635000', '102000000', band.lowerE6.toString(), band.upperE6.toString());
  assert.deepEqual(info, { unit: '% chance', label: 'Polymarket: X YES', baseline: 63.5, current: 64.77, lower: 43.5, upper: 83.5, decimals: 1 });
  assert.equal(priceInfo('polymarket', 'x', '635000', null, '1', '2')?.current, null);
});

test('GET /v1/markets serves the odds as the price with the frozen market', async () => {
  const db = openState(':memory:');
  initBenchmarkStore(db); initHedgeStore(db); initMarketStore(db);
  const app = new Hono();
  registerMarketRoutes(app, db);
  const rec: MarketRecord = {
    address: '0xC8c0EFF4B450E906165d4d47B76A1d5c097B41A4', seriesId: 'pm-test', longToken: '0x0000000000000000000000000000000000B347D3',
    shortToken: '0x0000000000000000000000000000000000B347d4', maker: '0xCE39C28277c58e0C4c47Ac77e56797545e1F7A77', expiry: NOW + 3600,
    settlementDeadline: NOW + 4800, lowerE6: band.lowerE6.toString(), upperE6: band.upperE6.toString(), createdAt: 1,
  };
  registerMarket(db, rec);
  const manifest = parseManifest(input());
  const snap = createSnapshot(manifest, { observedAt: NOW, sourceObservedAt: NOW, inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: '635000' }, NOW);
  stageSnapshot(db, manifest, snap);
  attachSnapshotAnchor(db, snap.evidenceHash, { topicId: '0.0.1', sequence: '1', transactionId: '0.0.1-1-1' });

  const body = (await (await app.request(`/v1/markets/${rec.address}`)).json()) as { underlying: Record<string, unknown> & { price: Record<string, unknown> } };
  assert.equal(body.underlying.kind, 'polymarket');
  assert.equal(body.underlying.label, 'Polymarket: Satoshi moves any Bitcoin in 2026 YES');
  assert.equal(body.underlying.priceUnits, 'micro-probability');
  assert.equal(body.underlying.paysMoreIf, 'the Polymarket odds rise');
  assert.match(String(body.underlying.basisRisk), /NOT on how the event finally resolves/);
  assert.deepEqual(body.underlying.polymarket, block);
  assert.deepEqual(body.underlying.price, { unit: '% chance', label: 'Polymarket: Satoshi moves any Bitcoin in 2026 YES', baseline: 63.5, current: 63.5, lower: 43.5, upper: 83.5, decimals: 1 });
});
