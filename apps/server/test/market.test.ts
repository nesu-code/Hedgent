import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { openState } from '../src/state/db.js';
import { initBenchmarkStore } from '../src/benchmark/store.js';
import { initHedgeStore, reserveAction, recordActionSubmission, recordActionConfirmed } from '../src/agent/store.js';
import { initMarketStore, registerMarket, type MarketRecord } from '../src/market/store.js';
import { registerMarketRoutes } from '../src/market/routes.js';
import { askMicros, fairMicros, longPayoutMicros } from '../src/market/pricing.js';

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
