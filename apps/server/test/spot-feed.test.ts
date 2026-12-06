import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSpotFeed, parseBinance, parseCoinbase, parseCoingecko, parseKraken, readSpot, sourceUrls } from '../src/benchmark/spot-feed.js';
import { KIND_ALIASES, UNDERLYINGS, UNDERLYING_KINDS } from '../src/benchmark/underlyings.js';

const B = { min: 0.005, max: 2 };

test('source parsers reduce each exchange to one USD price', () => {
  assert.equal(parseCoinbase({ data: { amount: '0.04926', base: 'HBAR', currency: 'USD' } }, B), 0.04926);
  assert.equal(parseKraken({ error: [], result: { HBARUSD: { c: ['0.049290000', '99.68'] } } }, B), 0.04929);
  assert.equal(parseBinance({ symbol: 'HBARUSDT', price: '0.04932000' }, B), 0.04932);
  assert.equal(parseCoingecko({ 'hedera-hashgraph': { usd: 0.0488888 } }, 'hedera-hashgraph', B), 0.0488888);
  assert.throws(() => parseCoinbase({ data: { amount: '49' } }, B), /out of bounds/);
  assert.throws(() => parseKraken({ error: ['EQuery:Unknown asset pair'] }, B), /no ticker/);
  assert.throws(() => parseBinance({ price: 'abc' }, B), /out of bounds/);
});

test('kraken parser accepts its internal pair names (XXBTZUSD)', () => {
  assert.equal(parseKraken({ error: [], result: { XXBTZUSD: { c: ['43718.30000', '0.004'] } } }, { min: 1000, max: 1e7 }), 43718.3);
});

test('registry: every kind has an https source and at least four source symbols; aliases resolve', () => {
  for (const kind of UNDERLYING_KINDS) {
    const u = UNDERLYINGS[kind];
    assert.ok(Object.keys(sourceUrls(kind)).length >= 4);
    assert.ok(u.sku.length <= 128);
    if (kind !== 'usd-idr') assert.ok(sourceUrls(kind).kraken && sourceUrls(kind).coingecko);
    assert.ok(u.sourceUrl.startsWith('https://'));
    assert.ok(u.minUsd < u.maxUsd);
  }
  assert.deepEqual(Object.keys(KIND_ALIASES).sort(), ['btc', 'eth', 'gold', 'hbar', 'sauce', 'usd-idr', 'usdc-peg', 'usdt-peg']);
  assert.match(UNDERLYINGS['paxg-usd'].label, /tokenized gold, a proxy for the gold price/);
  assert.match(UNDERLYINGS['paxg-usd'].sku, /tokenized gold, a proxy for the gold price/);
  assert.equal(sourceUrls('btc-usd').kraken, 'https://api.kraken.com/0/public/Ticker?pair=XBTUSD');
  assert.equal(sourceUrls('paxg-usd').binance, 'https://api.binance.com/api/v3/ticker/price?symbol=PAXGUSDT');
});

type Prices = { coinbase: string; kraken: string; binance: string; coingecko: number };
type Kind = 'hbar-usd' | 'btc-usd';

/** Response bodies for the four hosts, shaped like the real APIs for the given asset. */
function bodies(kind: Kind, prices: Prices): Record<string, unknown> {
  const u = UNDERLYINGS[kind];
  return {
    'api.coinbase.com': { data: { amount: prices.coinbase } },
    'api.kraken.com': { result: { [u.kraken]: { c: [prices.kraken, '1'] } } },
    'api.binance.com': { price: prices.binance },
    'api.coingecko.com': { [u.coingecko]: { usd: prices.coingecko } },
  };
}

const HBAR = { coinbase: '0.0492', kraken: '0.0494', binance: '0.0496', coingecko: 0.0498 };

function fakeFetch(failing: string[], kind: Kind = 'hbar-usd', prices: Prices = HBAR): typeof fetch {
  const b = bodies(kind, prices);
  return (async (url: RequestInfo | URL) => {
    const host = new URL(String(url)).host;
    if (failing.includes(host)) return new Response('down', { status: 503 });
    return new Response(JSON.stringify(b[host]), { status: 200 });
  }) as typeof fetch;
}

test('composite is the median of answering sources and needs a quorum of 3', async () => {
  const all = await readSpot('hbar-usd', fakeFetch([]));
  assert.equal(all.priceMicros, '49500'); // median of 49200, 49400, 49600, 49800
  assert.equal(all.quotes.length, 4);
  const three = await readSpot('hbar-usd', fakeFetch(['api.binance.com']));
  assert.equal(three.priceMicros, '49400');
  assert.deepEqual(three.failures, ['binance: binance: HTTP 503']);
  await assert.rejects(() => readSpot('hbar-usd', fakeFetch(['api.binance.com', 'api.kraken.com'])), /only 2 of 4 HBAR\/USD/);
});

test('the same feed prices BTC/USD with its own symbols and bounds', async () => {
  const btc = await readSpot('btc-usd', fakeFetch([], 'btc-usd', { coinbase: '43700.5', kraken: '43718.3', binance: '43785.56', coingecko: 43660 }));
  assert.equal(btc.priceMicros, '43709400000'); // median of 43660, 43700.5, 43718.3, 43785.56
  // An HBAR-sized price is outside BTC's bounds, so it is rejected rather than published.
  await assert.rejects(() => readSpot('btc-usd', fakeFetch([], 'btc-usd', HBAR)), /only 0 of 4/);
});

test('streaming feed reuses a failed source briefly and publishes a rolling median', async () => {
  let t = 1_000;
  let failing: string[] = [];
  let coinbase = '0.0492';
  const fetcher = (async (url: RequestInfo | URL) => {
    const host = new URL(String(url)).host;
    if (failing.includes(host)) return new Response('down', { status: 503 });
    return new Response(JSON.stringify(bodies('hbar-usd', { ...HBAR, coinbase })[host]));
  }) as typeof fetch;
  const read = createSpotFeed('hbar-usd', { fetcher, clock: () => t, sourceTtlSeconds: 600, windowSeconds: 300 });

  assert.equal((await read()).priceMicros, '49500');
  failing = ['api.coinbase.com']; t += 60;
  const cached = await read();
  assert.ok(cached.quotes.some((q) => q.source === 'coinbase:cached'));
  assert.equal(cached.priceMicros, '49500');
  failing = []; coinbase = '0.0600'; t += 60;
  assert.equal((await read()).priceMicros, '49500'); // one high print is outvoted by the window
  t += 400; // window rolls past the old readings
  assert.equal((await read()).priceMicros, '49700');
  failing = ['api.coinbase.com', 'api.kraken.com']; t += 700; // cached values expired
  await assert.rejects(() => read(), /usable/);
});

// ---- Hyperliquid (fifth source) ----
import { LEGACY_SPOT_SOURCES, SPOT_SOURCES, currentSpotSources, parseHyperliquid, spotSourcesFor } from '../src/benchmark/spot-feed.js';
import { parseManifest } from '../src/benchmark/index.js';

test('hyperliquid parser reads the allMids string for the coin', () => {
  assert.equal(parseHyperliquid({ BTC: '44015.5', HBAR: '0.048474' }, 'HBAR', B), 0.048474);
  assert.throws(() => parseHyperliquid({ BTC: '44015.5' }, 'HBAR', B), /no HBAR/);
  assert.throws(() => parseHyperliquid({ HBAR: 0.05 }, 'HBAR', B), /no HBAR/);
  assert.throws(() => parseHyperliquid([], 'HBAR', B), /not an object/);
  assert.throws(() => parseHyperliquid(null, 'HBAR', B), /not an object/);
  assert.throws(() => parseHyperliquid({ HBAR: 'abc' }, 'HBAR', B), /out of bounds/);
  assert.throws(() => parseHyperliquid({ HBAR: '49' }, 'HBAR', B), /out of bounds/);
});

test('only btc, eth, hbar and gold get Hyperliquid; usdt stays on four', () => {
  for (const k of ['btc-usd', 'eth-usd', 'hbar-usd', 'paxg-usd'] as const) {
    assert.deepEqual(currentSpotSources(k), SPOT_SOURCES);
    assert.match(UNDERLYINGS[k].sku, /Hyperliquid/);
    assert.ok(UNDERLYINGS[k].sku.length <= 128, 'sku fits the manifest limit');
  }
  assert.deepEqual(currentSpotSources('usdt-usd'), LEGACY_SPOT_SOURCES);
  assert.doesNotMatch(UNDERLYINGS['usdt-usd'].sku, /Hyperliquid/);
  assert.equal(SPOT_SOURCES.length, 5);
});

/** Fake of all five hosts; the Hyperliquid one is a POST of allMids. */
function fakeFetch5(failing: string[], hl: unknown = { HBAR: '0.0500' }): typeof fetch {
  const b = { ...bodies('hbar-usd', HBAR), 'api.hyperliquid.xyz': hl };
  return (async (url: RequestInfo | URL, init?: RequestInit) => {
    const host = new URL(String(url)).host;
    if (host === 'api.hyperliquid.xyz') assert.equal(init?.method, 'POST'), assert.equal(init?.body, '{"type":"allMids"}');
    if (failing.includes(host)) return new Response('down', { status: 503 });
    return new Response(JSON.stringify(b[host as keyof typeof b]), { status: 200 });
  }) as typeof fetch;
}

test('five sources: 3-of-5 passes, 2-of-5 fails', async () => {
  const all = await readSpot('hbar-usd', fakeFetch5([]), SPOT_SOURCES);
  assert.equal(all.quotes.length, 5);
  assert.equal(all.priceMicros, '49600'); // median of 49200, 49400, 49600, 49800, 50000
  const three = await readSpot('hbar-usd', fakeFetch5(['api.binance.com', 'api.kraken.com']), SPOT_SOURCES);
  assert.equal(three.quotes.length, 3);
  assert.equal(three.priceMicros, '49800'); // 49200, 49800, 50000
  await assert.rejects(
    () => readSpot('hbar-usd', fakeFetch5(['api.binance.com', 'api.kraken.com', 'api.hyperliquid.xyz']), SPOT_SOURCES),
    /only 2 of 5 HBAR\/USD/,
  );
  const missing = await readSpot('hbar-usd', fakeFetch5([], { BTC: '1' }), SPOT_SOURCES);
  assert.equal(missing.quotes.length, 4);
  assert.match(missing.failures[0], /hyperliquid: no HBAR/);
});

test('a frozen four-source manifest keeps exactly four sources and never calls Hyperliquid', async () => {
  const oldSku = 'HBAR/USD spot per HBAR: 5-min rolling median of Coinbase, Kraken, Binance, CoinGecko';
  assert.deepEqual(spotSourcesFor('hbar-usd', oldSku), LEGACY_SPOT_SOURCES);
  assert.deepEqual(spotSourcesFor('hbar-usd', UNDERLYINGS['hbar-usd'].sku), SPOT_SOURCES);
  assert.deepEqual(spotSourcesFor('usdt-usd', `${oldSku}, Hyperliquid`), LEGACY_SPOT_SOURCES);
  const hosts: string[] = [];
  const spy = ((url: RequestInfo | URL, init?: RequestInit) => {
    hosts.push(new URL(String(url)).host);
    return fakeFetch5([])(url, init);
  }) as typeof fetch;
  const r = await readSpot('hbar-usd', spy, spotSourcesFor('hbar-usd', oldSku));
  assert.equal(r.quotes.length, 4);
  assert.equal(r.priceMicros, '49500');
  assert.ok(!hosts.includes('api.hyperliquid.xyz'));
  // an old manifest still parses and hashes unchanged: no new keys were added to the schema
  const m = parseManifest({
    v: 3, underlying: 'hbar-usd', seriesId: 'old-hbar', mode: 'live', modelSku: 'x', llmSource: 'https://x.example', gpuSku: oldSku,
    gpuSource: 'https://api.coinbase.com/v2/prices/HBAR-USD/spot', inputTokens: 1000, outputTokens: 500,
    baselineInputRateMicros: '1', baselineOutputRateMicros: '1', baselineGpuHourlyMicros: '49500', expiry: 2_000_000_000,
    observationWindowSeconds: 3600, maxAgeSeconds: 3600, lowerE6: '75000000', upperE6: '125000000',
  });
  assert.deepEqual(spotSourcesFor(m.underlying as 'hbar-usd', m.gpuSku), LEGACY_SPOT_SOURCES);
});


// ---- SAUCE: Kraken, MEXC, CoinGecko, SaucerSwap; 3-of-4 with a 10% outlier cut ----
import { parseMexc, parseSaucerswap } from '../src/benchmark/spot-feed.js';

const SB = { min: 0.0005, max: 1 };
const SAUCE_ID = '0.0.731861';

test('sauce parsers read MEXC and the SaucerSwap token record', () => {
  assert.equal(parseMexc({ symbol: 'SAUCEUSDT', price: '0.00751' }, SB), 0.00751);
  assert.throws(() => parseMexc({ price: '7.5' }, SB), /out of bounds/);
  assert.equal(parseSaucerswap({ id: SAUCE_ID, priceUsd: 0.007548 }, SAUCE_ID, SB), 0.007548);
  assert.throws(() => parseSaucerswap({ id: '0.0.1', priceUsd: 0.0075 }, SAUCE_ID, SB), /no token/);
  assert.throws(() => parseSaucerswap({ id: SAUCE_ID, priceUsd: null }, SAUCE_ID, SB), /out of bounds/);
});

test('sauce uses its own four sources, frozen regardless of the label', () => {
  const four = ['kraken', 'mexc', 'coingecko', 'saucerswap'];
  assert.deepEqual(currentSpotSources('sauce-usd'), four);
  assert.deepEqual(spotSourcesFor('sauce-usd', UNDERLYINGS['sauce-usd'].sku), four);
  assert.ok(UNDERLYINGS['sauce-usd'].sku.length <= 128);
  assert.equal(sourceUrls('sauce-usd').saucerswap, `https://api.saucerswap.finance/tokens/${SAUCE_ID}`);
  assert.equal(sourceUrls('sauce-usd').mexc, 'https://api.mexc.com/api/v3/ticker/price?symbol=SAUCEUSDT');
  assert.equal(sourceUrls('sauce-usd').coinbase, undefined);
});

function sauceFetch(over: { kraken?: string; mexc?: string; cg?: number; dex?: number; down?: string[] } = {}): typeof fetch {
  const b: Record<string, unknown> = {
    'api.kraken.com': { result: { SAUCEUSD: { c: [over.kraken ?? '0.00748', '1'] } } },
    'api.mexc.com': { symbol: 'SAUCEUSDT', price: over.mexc ?? '0.00751' },
    'api.coingecko.com': { saucerswap: { usd: over.cg ?? 0.00752 } },
    'api.saucerswap.finance': { id: SAUCE_ID, priceUsd: over.dex ?? 0.00755 },
  };
  return (async (url: RequestInfo | URL) => {
    const host = new URL(String(url)).host;
    if (over.down?.includes(host)) return new Response('down', { status: 503 });
    return new Response(JSON.stringify(b[host]), { status: 200 });
  }) as typeof fetch;
}
const SAUCE_SOURCES = currentSpotSources('sauce-usd');

test('sauce composite is the median of four; one source down still passes, two down fails', async () => {
  const all = await readSpot('sauce-usd', sauceFetch(), SAUCE_SOURCES);
  assert.equal(all.quotes.length, 4);
  assert.equal(all.priceMicros, '7515'); // median of 7480, 7510, 7520, 7550
  const three = await readSpot('sauce-usd', sauceFetch({ down: ['api.mexc.com'] }), SAUCE_SOURCES);
  assert.equal(three.quotes.length, 3);
  assert.equal(three.priceMicros, '7520');
  await assert.rejects(() => readSpot('sauce-usd', sauceFetch({ down: ['api.mexc.com', 'api.kraken.com'] }), SAUCE_SOURCES), /only 2 of 4 SAUCE\/USD/);
});

test('sauce: a manipulated DEX price more than 10% off the median is dropped, not averaged in', async () => {
  const r = await readSpot('sauce-usd', sauceFetch({ dex: 0.0095 }), SAUCE_SOURCES);
  assert.equal(r.quotes.length, 3);
  assert.ok(!r.quotes.some((q) => q.source === 'saucerswap'));
  assert.equal(r.priceMicros, '7510'); // median of 7480, 7510, 7520
  assert.match(r.failures.join(';'), /saucerswap: outlier/);
  // an outlier plus a down source leaves only two usable sources: refused
  await assert.rejects(() => readSpot('sauce-usd', sauceFetch({ dex: 0.0095, down: ['api.kraken.com'] }), SAUCE_SOURCES), /only 2 of 4/);
});

test('sauce: a price inside the 10% cut is kept but cannot move the median past its neighbours', async () => {
  const r = await readSpot('sauce-usd', sauceFetch({ dex: 0.0081 }), SAUCE_SOURCES);
  assert.equal(r.quotes.length, 4);
  assert.equal(r.priceMicros, '7515'); // median of 7480, 7510, 7520, 8100 (8% above the median, inside the cut)
});


// ---- USD/IDR: open.er-api, Frankfurter, Coinbase FX, Indodax; 3-of-4, 2% cut, two daily and two live sources ----
import { parseCoinbaseFx, parseFrankfurter, parseIndodax, parseOpenErApi } from '../src/benchmark/spot-feed.js';

const IB = { min: 5_000, max: 60_000 };
const NOW = 1_796_600_000;
const HOUR = 3600;
const IDR_SOURCES = currentSpotSources('usd-idr');
const isoDate = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 10);

test('usd-idr source parsers read each public API shape', () => {
  assert.equal(parseOpenErApi({ result: 'success', time_last_update_unix: NOW - 3 * HOUR, rates: { IDR: 18413.2 } }, IB), 18413.2);
  assert.equal(parseFrankfurter({ base: 'USD', date: '2026-12-04', rates: { IDR: 18407 } }, IB), 18407);
  assert.equal(parseCoinbaseFx({ data: { currency: 'USD', rates: { IDR: '18392.5' } } }, IB), 18392.5);
  assert.equal(parseIndodax({ ticker: { last: '18504', server_time: NOW } }, IB), 18504);
  assert.throws(() => parseOpenErApi({ result: 'error', rates: { IDR: 18413 } }, IB), /not success/);
  assert.throws(() => parseOpenErApi({ rates: { IDR: 18 } }, IB), /out of bounds/);
  assert.throws(() => parseFrankfurter({ rates: {} }, IB), /out of bounds/);
  assert.throws(() => parseCoinbaseFx({ data: {} }, IB), /no rates/);
  assert.throws(() => parseIndodax({ ticker: { last: 'abc' } }, IB), /out of bounds/);
  assert.throws(() => parseIndodax({}, IB), /no ticker/);
});

test('usd-idr: a daily source 20 hours old is fresh, a 5-day-old one is refused', () => {
  const f = { now: NOW, maxAgeSeconds: UNDERLYINGS['usd-idr'].maxSourceAgeSeconds };
  assert.equal(parseOpenErApi({ time_last_update_unix: NOW - 20 * HOUR, rates: { IDR: 18413 } }, IB, f), 18413);
  assert.equal(parseFrankfurter({ date: isoDate(NOW - 20 * HOUR), rates: { IDR: 18407 } }, IB, f), 18407);
  assert.equal(parseFrankfurter({ date: isoDate(NOW - 3 * 86_400), rates: { IDR: 18407 } }, IB, f), 18407); // ECB Friday fix on a Monday
  assert.throws(() => parseOpenErApi({ time_last_update_unix: NOW - 5 * 86_400, rates: { IDR: 18413 } }, IB, f), /openerapi: data is 120h old/);
  assert.throws(() => parseFrankfurter({ date: isoDate(NOW - 6 * 86_400), rates: { IDR: 18407 } }, IB, f), /frankfurter: data is/);
});

test('usd-idr registry: four sources, frozen, urls, Rp bounds, no dollar sources', () => {
  assert.deepEqual(currentSpotSources('usd-idr'), ['openerapi', 'frankfurter', 'coinbasefx', 'indodax']);
  assert.deepEqual(spotSourcesFor('usd-idr', 'anything'), IDR_SOURCES);
  const u = sourceUrls('usd-idr');
  assert.equal(u.openerapi, 'https://open.er-api.com/v6/latest/USD');
  assert.equal(u.frankfurter, 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=IDR');
  assert.equal(u.coinbasefx, 'https://api.coinbase.com/v2/exchange-rates?currency=USD');
  assert.equal(u.indodax, 'https://indodax.com/api/ticker/usdtidr');
  assert.equal(u.binance, undefined);
  assert.equal(UNDERLYINGS['usd-idr'].maxDeviationPct, 2);
  assert.match(UNDERLYINGS['usd-idr'].basisRisk, /daily/);
  assert.match(UNDERLYINGS['usd-idr'].basisRisk, /USDT treated as USD/);
});

function idrFetch(over: { er?: number; fr?: number; cb?: string; ix?: string; erAgeH?: number; down?: string[] } = {}): typeof fetch {
  const b: Record<string, unknown> = {
    'open.er-api.com': { result: 'success', time_last_update_unix: NOW - (over.erAgeH ?? 20) * HOUR, rates: { IDR: over.er ?? 18413 } },
    'api.frankfurter.dev': { base: 'USD', date: isoDate(NOW - 20 * HOUR), rates: { IDR: over.fr ?? 18407 } },
    'api.coinbase.com': { data: { currency: 'USD', rates: { IDR: over.cb ?? '18392' } } },
    'indodax.com': { ticker: { last: over.ix ?? '18504', server_time: NOW } },
  };
  return (async (url: RequestInfo | URL) => {
    const host = new URL(String(url)).host;
    if (over.down?.includes(host)) return new Response('down', { status: 503 });
    return new Response(JSON.stringify(b[host]), { status: 200 });
  }) as typeof fetch;
}
const idrRead = (f: typeof fetch) => createSpotFeed('usd-idr', { fetcher: f, sources: IDR_SOURCES, windowSeconds: 0, sourceTtlSeconds: 0, clock: () => NOW })();

test('usd-idr composite: median of four, one down passes (3-of-4), two down fails', async () => {
  const all = await idrRead(idrFetch());
  assert.equal(all.quotes.length, 4);
  assert.equal(all.priceMicros, '18410000000'); // median of 18392, 18407, 18413, 18504 = (18407+18413)/2 = 18410, in micro-IDR
  const three = await idrRead(idrFetch({ down: ['indodax.com'] }));
  assert.equal(three.quotes.length, 3);
  assert.equal(three.priceMicros, '18407000000');
  await assert.rejects(() => idrRead(idrFetch({ down: ['indodax.com', 'api.coinbase.com'] })), /only 2 of 4 USD\/IDR/);
});

test('usd-idr: a source more than 2% from the median is cut, not averaged in', async () => {
  const r = await idrRead(idrFetch({ ix: '19200' })); // Indodax 4.3% above the rest
  assert.equal(r.quotes.length, 3);
  assert.ok(!r.quotes.some((q) => q.source === 'indodax'));
  assert.match(r.failures.join(';'), /indodax: outlier, more than 2%/);
  assert.equal(r.priceMicros, '18407000000');
  // inside the cut: Indodax at 1.5% above the median is kept
  assert.equal((await idrRead(idrFetch({ ix: '18690' }))).quotes.length, 4);
  // an outlier plus a down source leaves two usable sources: refused
  await assert.rejects(() => idrRead(idrFetch({ ix: '19200', down: ['api.coinbase.com'] })), /only 2 of 4/);
});

test('usd-idr: a daily source 20 hours old still counts; one 5 days old does not', async () => {
  const ok = await idrRead(idrFetch({ erAgeH: 20 }));
  assert.ok(ok.quotes.some((q) => q.source === 'openerapi'));
  const stale = await idrRead(idrFetch({ erAgeH: 120 }));
  assert.ok(!stale.quotes.some((q) => q.source === 'openerapi'));
  assert.match(stale.failures.join(';'), /openerapi: data is 120h old/);
  assert.equal(stale.quotes.length, 3);
});

test('usd-idr: Indodax string price is parsed and converted to micro-IDR', async () => {
  const r = await idrRead(idrFetch());
  assert.equal(r.quotes.find((q) => q.source === 'indodax')?.micros, '18504000000');
});
