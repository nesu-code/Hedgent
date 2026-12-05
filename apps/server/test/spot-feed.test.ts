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

test('registry: every kind has four source symbols and an https source; aliases resolve', () => {
  for (const kind of UNDERLYING_KINDS) {
    const u = UNDERLYINGS[kind];
    assert.ok(u.coinbase && u.kraken && u.binance && u.coingecko);
    assert.ok(u.sourceUrl.startsWith('https://'));
    assert.ok(u.minUsd < u.maxUsd);
  }
  assert.deepEqual(Object.keys(KIND_ALIASES).sort(), ['btc', 'eth', 'gold', 'hbar', 'usdt-peg']);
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
