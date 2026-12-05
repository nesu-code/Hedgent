import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { openState } from '../src/state/db.js';
import { initBenchmarkStore } from '../src/benchmark/store.js';
import { initHedgeStore, reserveAction, recordActionSubmission, recordActionConfirmed } from '../src/agent/store.js';
import { initMarketStore, registerMarket, type MarketRecord } from '../src/market/store.js';
import { registerMarketRoutes } from '../src/market/routes.js';
import { askMicros, fairMicros, longPayoutMicros } from '../src/market/pricing.js';
import { recoverTypedDataAddress, type Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { initQuoteStore, registerQuoteRoutes, type QuoteConfig } from '../src/market/quote-routes.js';
import { stageSnapshot, attachSnapshotAnchor } from '../src/benchmark/store.js';
import { createSnapshot, parseManifest } from '../src/benchmark/index.js';
import { registerPositionRoutes } from '../src/market/positions.js';

const LOWER = 95_000_000n;
const UPPER = 135_000_000n;

test('long payout mirrors the contract: clamps at the band edges, linear inside', () => {
  assert.equal(longPayoutMicros(90_000_000n, LOWER, UPPER), 0n);
  assert.equal(longPayoutMicros(LOWER, LOWER, UPPER), 0n);
  assert.equal(longPayoutMicros(110_000_000n, LOWER, UPPER), 375_000n);
  assert.equal(longPayoutMicros(UPPER, LOWER, UPPER), 1_000_000n);
  assert.equal(longPayoutMicros(200_000_000n, LOWER, UPPER), 1_000_000n);
  assert.equal(fairMicros('SHORT', 110_000_000n, LOWER, UPPER), 625_000n);
});

test('ask price adds the spread, rounds up and stays within 1..1e6', () => {
  assert.equal(askMicros(125_000n, 200n), 127_500n);
  assert.equal(askMicros(1n, 200n), 2n);
  assert.equal(askMicros(0n, 200n), 1n);
  assert.equal(askMicros(990_000n, 200n), 1_000_000n);
});

function setup() {
  const db = openState(':memory:');
  initBenchmarkStore(db);
  initHedgeStore(db);
  initMarketStore(db);
  const app = new Hono();
  registerMarketRoutes(app, db);
  return { db, app };
}

const MARKET: MarketRecord = {
  address: '0xC8c0EFF4B450E906165d4d47B76A1d5c097B41A4',
  seriesId: 'sim-1',
  longToken: '0x0000000000000000000000000000000000B347D3',
  shortToken: '0x0000000000000000000000000000000000B347d4',
  maker: '0xCE39C28277c58e0C4c47Ac77e56797545e1F7A77',
  expiry: Math.floor(Date.now() / 1000) + 300,
  settlementDeadline: Math.floor(Date.now() / 1000) + 1500,
  lowerE6: LOWER.toString(),
  upperE6: UPPER.toString(),
  createdAt: 1,
};

test('registry stores lowercase addresses once and lists open markets', async () => {
  const { db, app } = setup();
  assert.equal(registerMarket(db, MARKET), true);
  assert.equal(registerMarket(db, MARKET), false);

  const res = await app.request('/v1/markets');
  const body = (await res.json()) as { markets: { address: string; status: string; payouts: unknown }[] };
  assert.equal(body.markets.length, 1);
  assert.equal(body.markets[0].address, MARKET.address.toLowerCase());
  assert.equal(body.markets[0].status, 'open');
  assert.equal(body.markets[0].payouts, null);

  const one = await app.request(`/v1/markets/${MARKET.address}`);
  assert.equal(one.status, 200);
  assert.equal((await app.request('/v1/markets/0xnope')).status, 400);
  assert.equal((await app.request('/v1/markets/0x0000000000000000000000000000000000000001')).status, 404);
});

test('a confirmed settle action marks the market settled with its payouts', async () => {
  const { db, app } = setup();
  registerMarket(db, MARKET);
  const key = `settle:${MARKET.seriesId}`;
  reserveAction(db, key, 'settle', '{}');
  recordActionSubmission(db, key, `0x${'a'.repeat(64)}`, 1);
  recordActionConfirmed(db, key, JSON.stringify({ longMicros: '375000', shortMicros: '625000' }));

  const body = (await (await app.request(`/v1/markets/${MARKET.address}`)).json()) as { status: string; payouts: unknown };
  assert.equal(body.status, 'settled');
  assert.deepEqual(body.payouts, { longMicros: '375000', shortMicros: '625000' });
});

test('an HBAR/USD market describes its underlying with price-leg names, not GPU ones', async () => {
  const { db, app } = setup();
  registerMarket(db, MARKET);
  const now = Math.floor(Date.now() / 1000);
  const manifest = parseManifest({
    v: 3, underlying: 'hbar-usd', seriesId: MARKET.seriesId, mode: 'live', modelSku: 'unused', llmSource: 'https://example.com/l',
    gpuSku: 'HBAR/USD spot median', gpuSource: 'https://example.com/p', inputTokens: 1000, outputTokens: 500,
    baselineInputRateMicros: '1', baselineOutputRateMicros: '1', baselineGpuHourlyMicros: '49500', expiry: MARKET.expiry,
    observationWindowSeconds: 600, maxAgeSeconds: 1800, lowerE6: MARKET.lowerE6, upperE6: MARKET.upperE6,
  });
  const snap = createSnapshot(manifest, { observedAt: now, sourceObservedAt: now, inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: '49500' }, now);
  stageSnapshot(db, manifest, snap);
  attachSnapshotAnchor(db, snap.evidenceHash, { topicId: '0.0.1', sequence: '1', transactionId: '0.0.1-1-1' });

  const body = (await (await app.request(`/v1/markets/${MARKET.address}`)).json()) as { underlying: Record<string, unknown> };
  assert.deepEqual(body.underlying, {
    kind: 'hbar-usd', mode: 'live', priceSku: 'HBAR/USD spot median', priceSource: 'https://example.com/p',
    priceUnits: 'micro-usd-per-hbar', baselinePriceMicros: '49500',
    label: 'HBAR/USD', paysMoreIf: 'HBAR/USD rises', basisRisk: body.underlying.basisRisk,
  });
  assert.match(String(body.underlying.basisRisk), /USDT/);
});

const MAKER_KEY = `0x${'11'.repeat(32)}` as const;
const MAKER = privateKeyToAccount(MAKER_KEY).address;
const TAKER = '0x266516B3C34232081E22DF2De51e2d235598c9A7';
const QUOTE_CONFIG: QuoteConfig = { makerKey: MAKER_KEY, spreadBps: 200n, maxUnits: 5n, ttlSeconds: 60, perMinutePerTaker: 2 };

function quoteSetup(inventory = 3n) {
  const { db, app } = setup();
  initQuoteStore(db);
  const now = Math.floor(Date.now() / 1000);
  const market = { ...MARKET, maker: MAKER.toLowerCase() };
  registerMarket(db, market);
  const manifest = parseManifest({
    v: 1, seriesId: market.seriesId, mode: 'replay', modelSku: 'm', llmSource: 'https://example.com/l', gpuSku: 'g',
    gpuSource: 'https://example.com/g', inputTokens: 1000, outputTokens: 500, baselineInputRateMicros: '150000',
    baselineOutputRateMicros: '500000', baselineGpuHourlyMicros: '1000000', expiry: market.expiry,
    observationWindowSeconds: 600, maxAgeSeconds: 1800, lowerE6: market.lowerE6, upperE6: market.upperE6,
  });
  const snap = createSnapshot(manifest, { observedAt: now, sourceObservedAt: now - 1, inputRateMicros: '150000', outputRateMicros: '500000', gpuHourlyMicros: '1000000' }, now);
  stageSnapshot(db, manifest, snap);
  attachSnapshotAnchor(db, snap.evidenceHash, { topicId: '0.0.1', sequence: '1', transactionId: '0.0.1-1-1' });
  registerQuoteRoutes(app, db, QUOTE_CONFIG, async () => inventory);
  return { db, app, market };
}

const post = (app: Hono, body: unknown) =>
  app.request('/v1/quotes', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

test('quote: maker-signed, bound to the taker, priced at fair value plus spread', async () => {
  const { app, market } = quoteSetup();
  const res = await post(app, { market: market.address, side: 'LONG', units: 2, taker: TAKER });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { quote: Record<string, string> & { validUntil: number; signature: `0x${string}` }; fairMicros: string; totalMicros: string };
  assert.equal(body.fairMicros, '125000');
  assert.equal(body.quote.unitPriceMicros, '127500');
  assert.equal(body.totalMicros, '255000');
  assert.equal(body.quote.taker, TAKER);

  const signer = await recoverTypedDataAddress({
    domain: { name: 'HedgentMarket', version: '1', chainId: 296, verifyingContract: market.address as Address },
    types: { Quote: [
      { name: 'side', type: 'uint8' }, { name: 'maxUnits', type: 'uint256' }, { name: 'unitPriceMicros', type: 'uint256' },
      { name: 'validUntil', type: 'uint64' }, { name: 'nonce', type: 'uint256' }, { name: 'taker', type: 'address' },
    ] },
    primaryType: 'Quote',
    message: { side: 0, maxUnits: 2n, unitPriceMicros: 127500n, validUntil: BigInt(body.quote.validUntil), nonce: BigInt(body.quote.nonce), taker: TAKER },
    signature: body.quote.signature,
  });
  assert.equal(signer, MAKER);
});

test('quote guards: bad input, unit cap, inventory, unknown market, rate limit', async () => {
  const { app, market } = quoteSetup(1n);
  assert.equal((await post(app, { market: market.address, side: 'UP', units: 1, taker: TAKER })).status, 400);
  assert.equal((await post(app, { market: market.address, side: 'LONG', units: 9, taker: TAKER })).status, 400);
  assert.equal((await post(app, { market: market.address, side: 'LONG', units: 2, taker: '0x7Fe2Df02c7F54D252e2471358C58D5c3Fd07c043' })).status, 409);
  assert.equal((await post(app, { market: '0x0000000000000000000000000000000000000001', side: 'LONG', units: 1, taker: '0x90A2c2D4504A0ef19950A33b2D90B997eF04106a' })).status, 404);
  const limited = '0xCE39C28277c58e0C4c47Ac77e56797545e1F7A77';
  await post(app, { market: market.address, side: 'LONG', units: 1, taker: limited });
  await post(app, { market: market.address, side: 'LONG', units: 1, taker: limited });
  assert.equal((await post(app, { market: market.address, side: 'LONG', units: 1, taker: limited })).status, 429);
});

test('quotes are disabled without a maker key', async () => {
  const { db, app } = setup();
  initQuoteStore(db);
  registerQuoteRoutes(app, db, null, async () => 0n);
  assert.equal((await post(app, {})).status, 503);
});

test('positions: only held markets, valued at settled payouts', async () => {
  const { db, app } = setup();
  registerMarket(db, MARKET);
  registerMarket(db, { ...MARKET, address: '0x0000000000000000000000000000000000000abc', seriesId: 'sim-2', longToken: '0x0000000000000000000000000000000000000a01', shortToken: '0x0000000000000000000000000000000000000a02' });
  const key = `settle:${MARKET.seriesId}`;
  reserveAction(db, key, 'settle', '{}');
  recordActionSubmission(db, key, `0x${'b'.repeat(64)}`, 1);
  recordActionConfirmed(db, key, JSON.stringify({ longMicros: '375000', shortMicros: '625000' }));
  const balances: Record<string, bigint> = { [MARKET.longToken.toLowerCase()]: 2n, [MARKET.shortToken.toLowerCase()]: 1n };
  registerPositionRoutes(app, db, async (token) => balances[token.toLowerCase()] ?? 0n);

  const body = (await (await app.request(`/v1/positions/${TAKER}`)).json()) as { positions: { seriesId: string; valueMicros: string; valueKind: string }[] };
  assert.equal(body.positions.length, 1);
  assert.equal(body.positions[0].valueMicros, '1375000');
  assert.equal(body.positions[0].valueKind, 'redeemable');
  assert.equal((await app.request('/v1/positions/nope')).status, 400);
});
