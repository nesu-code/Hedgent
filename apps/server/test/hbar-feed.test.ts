import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHbarFeed, parseBinance, parseCoinbase, parseCoingecko, parseKraken, readHbar } from '../src/benchmark/hbar-feed.js';

test('source parsers reduce each exchange to one USD-per-HBAR price', () => {
  assert.equal(parseCoinbase({ data: { amount: '0.04926', base: 'HBAR', currency: 'USD' } }), 0.04926);
  assert.equal(parseKraken({ error: [], result: { HBARUSD: { c: ['0.049290000', '99.68'] } } }), 0.04929);
  assert.equal(parseBinance({ symbol: 'HBARUSDT', price: '0.04932000' }), 0.04932);
  assert.equal(parseCoingecko({ 'hedera-hashgraph': { usd: 0.0488888 } }), 0.0488888);
  assert.throws(() => parseCoinbase({ data: { amount: '49' } }), /out of bounds/);
  assert.throws(() => parseKraken({ error: ['EQuery:Unknown asset pair'] }), /no HBARUSD/);
  assert.throws(() => parseBinance({ price: 'abc' }), /out of bounds/);
});

function bodies(prices: { coinbase: string; kraken: string; binance: string; coingecko: number }): Record<string, unknown> {
  return {
    'api.coinbase.com': { data: { amount: prices.coinbase } },
    'api.kraken.com': { result: { HBARUSD: { c: [prices.kraken, '1'] } } },
    'api.binance.com': { price: prices.binance },
    'api.coingecko.com': { 'hedera-hashgraph': { usd: prices.coingecko } },
  };
}

function fakeFetch(failing: string[], prices = { coinbase: '0.0492', kraken: '0.0494', binance: '0.0496', coingecko: 0.0498 }): typeof fetch {
  const b = bodies(prices);
  return (async (url: RequestInfo | URL) => {
    const host = new URL(String(url)).host;
    if (failing.includes(host)) return new Response('down', { status: 503 });
    return new Response(JSON.stringify(b[host]), { status: 200 });
  }) as typeof fetch;
}

test('composite is the median of answering sources and needs a quorum of 3', async () => {
  const all = await readHbar(fakeFetch([]));
  assert.equal(all.hbarUsdMicros, '49500'); // median of 49200, 49400, 49600, 49800
  assert.equal(all.quotes.length, 4);
  const three = await readHbar(fakeFetch(['api.binance.com']));
  assert.equal(three.hbarUsdMicros, '49400');
  assert.deepEqual(three.failures, ['binance: binance: HTTP 503']);
  await assert.rejects(() => readHbar(fakeFetch(['api.binance.com', 'api.kraken.com'])), /only 2 of 4/);
});

test('streaming feed reuses a failed source briefly and publishes a rolling median', async () => {
  let t = 1_000;
  let failing: string[] = [];
  let coinbase = '0.0492';
  const fetcher = (async (url: RequestInfo | URL) => {
    const host = new URL(String(url)).host;
    if (failing.includes(host)) return new Response('down', { status: 503 });
    return new Response(JSON.stringify(bodies({ coinbase, kraken: '0.0494', binance: '0.0496', coingecko: 0.0498 })[host]));
  }) as typeof fetch;
  const read = createHbarFeed({ fetcher, clock: () => t, sourceTtlSeconds: 600, windowSeconds: 300 });

  assert.equal((await read()).hbarUsdMicros, '49500');
  failing = ['api.coinbase.com']; t += 60;
  const cached = await read();
  assert.ok(cached.quotes.some((q) => q.source === 'coinbase:cached'));
  assert.equal(cached.hbarUsdMicros, '49500');
  failing = []; coinbase = '0.0600'; t += 60;
  assert.equal((await read()).hbarUsdMicros, '49500'); // one high print is outvoted by the window
  t += 400; // window rolls past the old readings
  assert.equal((await read()).hbarUsdMicros, '49700');
  failing = ['api.coinbase.com', 'api.kraken.com']; t += 700; // cached values expired
  await assert.rejects(() => read(), /usable/);
});
