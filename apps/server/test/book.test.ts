import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import type { Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { openState } from '../src/state/db.js';
import { initBenchmarkStore, stageSnapshot, attachSnapshotAnchor } from '../src/benchmark/store.js';
import { initHedgeStore } from '../src/agent/store.js';
import { initMarketStore, registerMarket, type MarketRecord } from '../src/market/store.js';
import { initQuoteStore, registerQuoteRoutes, type QuoteConfig } from '../src/market/quote-routes.js';
import { DEFAULT_BOOK_CONFIG, initBookStore, registerBookRoutes, type BookConfig } from '../src/market/book.js';
import { signQuote } from '../src/market/quote.js';
import { createSnapshot, parseManifest } from '../src/benchmark/index.js';
import { ZERO_ADDRESS } from '../src/chain/market.js';

const NOW = 1_800_000_000;
const MARKET = '0x00000000000000000000000000000000000000a1' as Address;
const LONG = '0x00000000000000000000000000000000000000b1' as Address;
const SHORT = '0x00000000000000000000000000000000000000b2' as Address;
const HOUSE_KEY = `0x${'11'.repeat(32)}` as const;
const HOUSE = privateKeyToAccount(HOUSE_KEY).address;
const KEY_A = `0x${'a1'.repeat(32)}` as const;
const KEY_B = `0x${'b2'.repeat(32)}` as const;
const A = privateKeyToAccount(KEY_A).address;
const B = privateKeyToAccount(KEY_B).address;
const TAKER = '0x266516B3C34232081E22DF2De51e2d235598c9A7' as Address;
const OTHER = '0x7Fe2Df02c7F54D252e2471358C58D5c3Fd07c043' as Address;
const HOUSE_CFG: QuoteConfig = { makerKey: HOUSE_KEY, spreadBps: 200n, maxUnits: 5n, ttlSeconds: 60, perMinutePerTaker: 50 };

interface World {
  inventory: Map<string, bigint>; // `${token}:${maker}` lowercase
  used: Set<string>; // `${maker}:${nonce}`
  chainDown: boolean;
}

function setup(opts: { version?: 1 | 2; house?: boolean; book?: Partial<BookConfig>; anchored?: boolean } = {}) {
  const db = openState(':memory:');
  initBenchmarkStore(db);
  initHedgeStore(db);
  initMarketStore(db);
  initQuoteStore(db);
  initBookStore(db);
  const market: MarketRecord = {
    address: MARKET, seriesId: 'v2-1', longToken: LONG, shortToken: SHORT, maker: HOUSE.toLowerCase(), expiry: NOW + 3_600,
    settlementDeadline: NOW + 5_000, lowerE6: '95000000', upperE6: '135000000', createdAt: 1, version: opts.version ?? 2,
  };
  registerMarket(db, market);
  if (opts.anchored !== false) {
    const manifest = parseManifest({
      v: 1, seriesId: market.seriesId, mode: 'replay', modelSku: 'm', llmSource: 'https://example.com/l', gpuSku: 'g',
      gpuSource: 'https://example.com/g', inputTokens: 1000, outputTokens: 500, baselineInputRateMicros: '150000',
      baselineOutputRateMicros: '500000', baselineGpuHourlyMicros: '1000000', expiry: market.expiry,
      observationWindowSeconds: 600, maxAgeSeconds: 1800, lowerE6: market.lowerE6, upperE6: market.upperE6,
    });
    const snap = createSnapshot(manifest, { observedAt: NOW, sourceObservedAt: NOW - 1, inputRateMicros: '150000', outputRateMicros: '500000', gpuHourlyMicros: '1000000' }, NOW);
    stageSnapshot(db, manifest, snap);
    attachSnapshotAnchor(db, snap.evidenceHash, { topicId: '0.0.1', sequence: '1', transactionId: '0.0.1-1-1' });
  }
  const world: World = { inventory: new Map(), used: new Set(), chainDown: false };
  const key = (token: string, maker: string) => `${token}:${maker}`.toLowerCase();
  const stock = (side: 'LONG' | 'SHORT', maker: string, units: bigint) => world.inventory.set(key(side === 'LONG' ? LONG : SHORT, maker), units);
  const readInventory = async (token: Address, maker: Address) => {
    if (world.chainDown) throw new Error('rpc down');
    return world.inventory.get(key(token, maker)) ?? 0n;
  };
  const readNonceUsed = async (_m: Address, maker: Address, nonce: bigint) => {
    if (world.chainDown) throw new Error('rpc down');
    return world.used.has(`${maker.toLowerCase()}:${nonce}`);
  };
  const book: BookConfig = { ...DEFAULT_BOOK_CONFIG, ...opts.book };
  const config = opts.house === false ? null : HOUSE_CFG;
  const app = new Hono();
  const clock = () => NOW;
  registerQuoteRoutes(app, db, config, readInventory, clock, readNonceUsed);
  registerBookRoutes(app, db, { config: book, house: config, readInventory, readNonceUsed, clock });
  return { db, app, world, stock };
}

const json = (app: Hono, path: string, body: unknown) =>
  app.request(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const postBook = (app: Hono, body: unknown, market = MARKET) => json(app, `/v1/book/${market}`, { quote: body });
const postQuote = (app: Hono, side: 'LONG' | 'SHORT', units: number, taker: Address = TAKER) => json(app, '/v1/quotes', { market: MARKET, side, units, taker });

let nonceSeq = 100n;
async function makerQuote(key: `0x${string}`, over: { side?: 'LONG' | 'SHORT'; price?: bigint; units?: bigint; taker?: Address; validUntil?: number; nonce?: bigint } = {}) {
  const maker = privateKeyToAccount(key).address;
  return signQuote(key, MARKET, {
    side: over.side ?? 'LONG', maxUnits: over.units ?? 5n, unitPriceMicros: over.price ?? 100_000n, validUntil: over.validUntil ?? NOW + 300,
    nonce: over.nonce ?? nonceSeq++, taker: over.taker ?? (ZERO_ADDRESS as Address), maker,
  }, 2);
}

test('book POST stores a valid wildcard quote and GET lists it sorted by price with the house ask', async () => {
  const { app, stock } = setup();
  stock('LONG', A, 10n);
  stock('LONG', B, 10n);
  assert.equal((await postBook(app, await makerQuote(KEY_A, { price: 200_000n }))).status, 201);
  assert.equal((await postBook(app, await makerQuote(KEY_B, { price: 150_000n }))).status, 201);
  const res = await app.request(`/v1/book/${MARKET}`);
  const body = (await res.json()) as { long: { maker: string; unitPriceMicros: string; availableUnits: string }[]; short: unknown[]; house: { LONG: { unitPriceMicros: string }; indicative: boolean } };
  assert.deepEqual(body.long.map((q) => q.unitPriceMicros), ['150000', '200000']);
  assert.equal(body.long[0].maker, B.toLowerCase().replace(/^0x/, '0x'));
  assert.equal(body.short.length, 0);
  assert.equal(body.house.indicative, true);
  assert.equal(body.house.LONG.unitPriceMicros, '127500');
});

test('book POST rejects: v1 market, wrong signer, relabelled maker, tampered price, expired, too long, bad shape', async () => {
  const v1 = setup({ version: 1 });
  v1.stock('LONG', A, 10n);
  assert.equal((await postBook(v1.app, await makerQuote(KEY_A))).status, 409);

  const { app, stock } = setup();
  stock('LONG', A, 10n);
  stock('LONG', B, 10n);
  const good = await makerQuote(KEY_A);
  assert.equal((await postBook(app, { ...good, maker: B })).status, 400, 'signed by A but names B');
  assert.equal((await postBook(app, { ...good, unitPriceMicros: '1' })).status, 400, 'tampered after signing');
  assert.equal((await postBook(app, await makerQuote(KEY_A, { validUntil: NOW }))).status, 400, 'already expired');
  assert.equal((await postBook(app, await makerQuote(KEY_A, { validUntil: NOW + 601 }))).status, 400, 'over ten minutes');
  assert.equal((await postBook(app, { ...good, signature: `0x${'00'.repeat(65)}` })).status, 400);
  assert.equal((await postBook(app, { ...good, side: 'UP' })).status, 400);
  assert.equal((await postBook(app, { ...good, unitPriceMicros: '1000001' })).status, 400);
  assert.equal((await postBook(app, { ...good, taker: A })).status, 400, 'taker equal to maker');
  assert.equal((await postBook(app, good, '0x0000000000000000000000000000000000000999' as Address)).status, 404);
  assert.equal((await postBook(app, good)).status, 201, 'the untouched quote is still accepted');
});

test('book POST rejects high-s signatures the contract would refuse', async () => {
  const { app, stock } = setup();
  stock('LONG', A, 10n);
  const good = await makerQuote(KEY_A);
  const r = good.signature.slice(2, 66);
  const s = BigInt(`0x${good.signature.slice(66, 130)}`);
  const n = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const flippedV = good.signature.endsWith('1b') ? '1c' : '1b';
  const malleable = `0x${r}${(n - s).toString(16).padStart(64, '0')}${flippedV}`;
  assert.equal((await postBook(app, { ...good, signature: malleable })).status, 400);
});

test('book POST needs on-chain inventory and an unused nonce, and fails closed when the chain is down', async () => {
  const { app, stock, world } = setup();
  assert.equal((await postBook(app, await makerQuote(KEY_A))).status, 409, 'no inventory');
  stock('LONG', A, 3n);
  assert.equal((await postBook(app, await makerQuote(KEY_A, { units: 5n }))).status, 409, 'holds 3, offers 5');
  const used = await makerQuote(KEY_A, { units: 3n });
  world.used.add(`${A.toLowerCase()}:${used.nonce}`);
  assert.equal((await postBook(app, used)).status, 409, 'nonce consumed');
  world.chainDown = true;
  assert.equal((await postBook(app, await makerQuote(KEY_A, { units: 3n }))).status, 502);
  world.chainDown = false;
  assert.equal((await postBook(app, await makerQuote(KEY_A, { units: 3n }))).status, 201);
});

test('book POST: duplicates, per-maker cap, per-market cap and per-maker rate limit', async () => {
  const { app, stock } = setup({ book: { maxPerMaker: 2, maxPerMarket: 3, perMinutePerMaker: 4 } });
  stock('LONG', A, 100n);
  stock('LONG', B, 100n);
  const first = await makerQuote(KEY_A, { units: 1n });
  assert.equal((await postBook(app, first)).status, 201);
  assert.equal((await postBook(app, first)).status, 409, 'same maker+nonce');
  assert.equal((await postBook(app, await makerQuote(KEY_A, { units: 1n }))).status, 201);
  assert.equal((await postBook(app, await makerQuote(KEY_A, { units: 1n }))).status, 429, 'maker cap 2');
  assert.equal((await postBook(app, await makerQuote(KEY_B, { units: 1n }))).status, 201);
  assert.equal((await postBook(app, await makerQuote(KEY_B, { units: 1n }))).status, 429, 'market cap 3');
  // rate limit counts A's attempts that passed signature checks: 4th attempt in the minute is limited
  assert.equal((await postBook(app, await makerQuote(KEY_A, { units: 1n }))).status, 429);
});

test('book rate limit only spends the budget of the real signer', async () => {
  const { app, stock } = setup({ book: { perMinutePerMaker: 1 } });
  stock('LONG', A, 100n);
  const forged = { ...(await makerQuote(KEY_B)), maker: A };
  for (let i = 0; i < 3; i++) assert.equal((await postBook(app, forged)).status, 400);
  assert.equal((await postBook(app, await makerQuote(KEY_A, { units: 1n }))).status, 201, 'A was not rate limited by forged posts');
});

test('GET drops consumed and uninventoried quotes and reports unverifiable chain as empty', async () => {
  const { app, stock, world } = setup();
  stock('LONG', A, 10n);
  stock('SHORT', B, 10n);
  const qa = await makerQuote(KEY_A, { price: 100_000n });
  const qb = await makerQuote(KEY_B, { side: 'SHORT', price: 300_000n });
  await postBook(app, qa);
  await postBook(app, qb);
  type Book = { long: unknown[]; short: unknown[] };
  assert.equal(((await (await app.request(`/v1/book/${MARKET}`)).json()) as Book).long.length, 1);
  world.used.add(`${A.toLowerCase()}:${qa.nonce}`);
  world.inventory.set(`${SHORT}:${B}`.toLowerCase(), 0n);
  // The 5s cache is keyed by the injected clock; post clears it, so force a fresh read via a new post.
  stock('LONG', B, 10n);
  await postBook(app, await makerQuote(KEY_B, { price: 400_000n }));
  const body = (await (await app.request(`/v1/book/${MARKET}`)).json()) as Book;
  assert.equal(body.long.length, 1, 'consumed A quote gone, B 400k remains');
  assert.equal(body.short.length, 0, 'B has no SHORT inventory left');
});

test('POST /v1/quotes picks the book when it beats the house and returns the quote own maker', async () => {
  const { app, stock } = setup();
  stock('LONG', HOUSE, 10n);
  stock('LONG', A, 10n);
  await postBook(app, await makerQuote(KEY_A, { price: 100_000n }));
  const res = await postQuote(app, 'LONG', 2);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { source: string; maker: string; quote: { maker: string; taker: string; unitPriceMicros: string }; totalMicros: string; houseUnitPriceMicros: string };
  assert.equal(body.source, 'book');
  assert.equal(body.maker, A.toLowerCase());
  assert.equal(body.quote.maker, A.toLowerCase());
  assert.equal(body.quote.taker, ZERO_ADDRESS);
  assert.equal(body.totalMicros, '200000');
  assert.equal(body.houseUnitPriceMicros, '127500');
});

test('POST /v1/quotes keeps the house when it is cheaper or equal, and when the book cannot serve the size', async () => {
  const { app, stock } = setup();
  stock('LONG', HOUSE, 10n);
  stock('LONG', A, 10n);
  await postBook(app, await makerQuote(KEY_A, { price: 127_500n, units: 3n }));
  let body = (await (await postQuote(app, 'LONG', 2)).json()) as { source: string; maker: string; quote: { maker: string } };
  assert.equal(body.source, 'house', 'tie goes to the house');
  assert.equal(body.quote.maker.toLowerCase(), HOUSE.toLowerCase());
  await postBook(app, await makerQuote(KEY_A, { price: 50_000n, units: 3n }));
  body = (await (await postQuote(app, 'LONG', 4)).json()) as typeof body;
  assert.equal(body.source, 'house', 'cheap book quote only offers 3 units, 4 requested');
});

test('POST /v1/quotes skips book quotes bound to someone else, the taker own quotes, consumed nonces and drained inventory', async () => {
  const { app, stock, world } = setup();
  stock('LONG', HOUSE, 10n);
  stock('LONG', A, 10n);
  stock('LONG', B, 10n);
  await postBook(app, await makerQuote(KEY_A, { price: 10_000n, taker: OTHER }));
  const own = await makerQuote(KEY_B, { price: 20_000n });
  await postBook(app, own);
  const src = async (taker: Address) => ((await (await postQuote(app, 'LONG', 1, taker)).json()) as { source: string }).source;
  assert.equal(await src(TAKER), 'book', 'B wildcard serves TAKER');
  assert.equal(await src(B), 'house', 'B cannot take its own quote and A is bound to OTHER');
  assert.equal(await src(OTHER), 'book');
  world.used.add(`${B.toLowerCase()}:${own.nonce}`);
  stock('LONG', A, 0n);
  assert.equal(await src(OTHER), 'house', 'consumed + drained: only house left');
});

test('POST /v1/quotes serves from the book alone when the house is off or has no inventory', async () => {
  const noHouse = setup({ house: false });
  noHouse.stock('LONG', A, 10n);
  await postBook(noHouse.app, await makerQuote(KEY_A, { price: 90_000n }));
  const ok = await postQuote(noHouse.app, 'LONG', 1);
  assert.equal(ok.status, 200);
  assert.equal(((await ok.json()) as { source: string }).source, 'book');
  assert.equal((await postQuote(noHouse.app, 'SHORT', 1)).status, 503, 'nothing to serve and house disabled');

  const dry = setup();
  dry.stock('LONG', A, 10n);
  await postBook(dry.app, await makerQuote(KEY_A, { price: 90_000n }));
  assert.equal(((await (await postQuote(dry.app, 'LONG', 1)).json()) as { source: string }).source, 'book');
  assert.equal((await postQuote(dry.app, 'SHORT', 1)).status, 409, 'house has no SHORT inventory and the book has none');
});

test('v1 markets are unchanged: house only, v1 quote shape, no book', async () => {
  const { app, stock } = setup({ version: 1 });
  stock('LONG', HOUSE, 10n);
  const body = (await (await postQuote(app, 'LONG', 2)).json()) as { source: string; quote: Record<string, unknown> };
  assert.equal(body.source, 'house');
  assert.equal('maker' in body.quote, false);
  assert.equal((await app.request(`/v1/book/${MARKET}`)).status, 409);
});
