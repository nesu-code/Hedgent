import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clobUrl, createPolymarketFeed, gammaUrl, lookupPolymarket, parseGamma, parseMidpoint, polymarketBand, readPolymarket, reconcile,
} from '../src/benchmark/polymarket.js';

const SLUG = 'will-satoshi-move-any-bitcoin-in-2026';
const REF = { slug: SLUG, tokenId: '111', outcome: 'Yes' };

const gammaRow = (over: Record<string, unknown> = {}) => ({
  slug: SLUG,
  question: 'Will Satoshi move any Bitcoin in 2026?',
  outcomes: '["Yes","No"]',
  outcomePrices: '["0.064","0.936"]',
  clobTokenIds: '["111","222"]',
  endDate: '2027-01-01T00:00:00Z',
  active: true,
  closed: false,
  ...over,
});

function fakeFetch(gamma: unknown, clob: unknown, status = { gamma: 200, clob: 200 }): typeof fetch {
  return (async (url: RequestInfo | URL) => {
    const u = new URL(String(url));
    if (u.host === 'gamma-api.polymarket.com') return new Response(JSON.stringify(gamma), { status: status.gamma });
    if (u.host === 'clob.polymarket.com') return new Response(JSON.stringify(clob), { status: status.clob });
    return new Response('?', { status: 404 });
  }) as typeof fetch;
}

test('parseGamma reads the chosen outcome, its token id and the end date', () => {
  const g = parseGamma([gammaRow()], SLUG, 'Yes');
  assert.equal(g.price, 0.064);
  assert.equal(g.tokenId, '111');
  assert.equal(g.endDate, Date.parse('2027-01-01T00:00:00Z') / 1000);
  assert.equal(parseGamma([gammaRow()], SLUG, 'no').price, 0.936);
  assert.equal(parseGamma([gammaRow({ outcomes: ['Yes', 'No'], outcomePrices: ['0.5', '0.5'], clobTokenIds: ['1', '2'] })], SLUG, 'Yes').tokenId, '1');
});

test('parseGamma rejects malformed JSON, missing markets and unknown outcomes', () => {
  assert.throws(() => parseGamma([gammaRow({ outcomePrices: '[0.1' })], SLUG, 'Yes'), /not valid JSON/);
  assert.throws(() => parseGamma([gammaRow({ outcomes: '"Yes"' })], SLUG, 'Yes'), /not an array/);
  assert.throws(() => parseGamma([], SLUG, 'Yes'), /no market with slug/);
  assert.throws(() => parseGamma({ error: 'x' }, SLUG, 'Yes'), /no market/);
  assert.throws(() => parseGamma([gammaRow()], SLUG, 'Maybe'), /not in/);
  assert.throws(() => parseGamma([gammaRow({ outcomePrices: '["1.5","0"]' })], SLUG, 'Yes'), /bad price/);
  assert.throws(() => parseGamma([gammaRow({ clobTokenIds: '["111"]' })], SLUG, 'Yes'), /differ in length/);
  assert.throws(() => parseGamma([gammaRow({ clobTokenIds: '["abc","2"]' })], SLUG, 'Yes'), /bad token id/);
});

test('parseMidpoint accepts {"mid":"0.064"} only', () => {
  assert.equal(parseMidpoint({ mid: '0.064' }), 0.064);
  assert.throws(() => parseMidpoint({ mid: 0.064 }), /bad midpoint/);
  assert.throws(() => parseMidpoint({ mid: 'x' }), /bad midpoint/);
  assert.throws(() => parseMidpoint({ mid: '2' }), /bad midpoint/);
  assert.throws(() => parseMidpoint(null), /not an object/);
});

test('reconcile averages two agreeing sources and refuses disagreement', () => {
  const g = parseGamma([gammaRow()], SLUG, 'Yes');
  assert.ok(Math.abs(reconcile(g, 0.07) - 0.067) < 1e-12);
  assert.ok(Math.abs(reconcile(g, 0.094) - 0.079) < 1e-12);
  assert.throws(() => reconcile(g, 0.1), /disagree/);
});

test('reconcile refuses closed, inactive and pinned markets', () => {
  const open = parseGamma([gammaRow()], SLUG, 'Yes');
  assert.throws(() => reconcile({ ...open, closed: true }, 0.064), /closed or inactive/);
  assert.throws(() => reconcile({ ...open, active: false }, 0.064), /closed or inactive/);
  assert.throws(() => reconcile({ ...open, price: 0.999 }, 0.998), /pinned/);
  assert.throws(() => reconcile({ ...open, price: 0 }, 0), /pinned/);
  assert.throws(() => reconcile(open, 0.995), /pinned/);
});

test('feed: both sources present and agreeing give the average in micro-probability', async () => {
  const read = createPolymarketFeed(REF, { fetcher: fakeFetch([gammaRow()], { mid: '0.07' }), clock: () => 1000 });
  const r = await read();
  assert.equal(r.priceMicros, '67000');
  assert.deepEqual(r.quotes, [{ source: 'gamma', micros: '64000' }, { source: 'clob', micros: '70000' }]);
  assert.deepEqual(r.failures, []);
});

test('feed: one source down, disagreement, closed market and a repointed token all throw', async () => {
  const up = [gammaRow()];
  await assert.rejects(createPolymarketFeed(REF, { fetcher: fakeFetch(up, { mid: '0.07' }, { gamma: 200, clob: 503 }) })(), /needs both sources.*clob: HTTP 503/);
  await assert.rejects(createPolymarketFeed(REF, { fetcher: fakeFetch(up, { mid: 'nope' }) })(), /needs both sources.*bad midpoint/);
  await assert.rejects(createPolymarketFeed(REF, { fetcher: fakeFetch(up, { mid: '0.2' }) })(), /disagree/);
  await assert.rejects(createPolymarketFeed(REF, { fetcher: fakeFetch([gammaRow({ closed: true })], { mid: '0.064' }) })(), /closed or inactive/);
  await assert.rejects(createPolymarketFeed(REF, { fetcher: fakeFetch([gammaRow({ outcomePrices: '["0.999","0.001"]' })], { mid: '0.999' }) })(), /pinned/);
  await assert.rejects(createPolymarketFeed({ ...REF, tokenId: '999' }, { fetcher: fakeFetch(up, { mid: '0.064' }) })(), /differs from the frozen/);
  await assert.rejects(createPolymarketFeed(REF, { fetcher: fakeFetch(up, { mid: '0.064' }, { gamma: 500, clob: 200 }) })(), /gamma: HTTP 500/);
});

test('feed: malformed gamma JSON in the body is a failure, not a price', async () => {
  const bad = (async (url: RequestInfo | URL) => (new URL(String(url)).host.startsWith('gamma')
    ? new Response('<html>', { status: 200 }) : new Response('{"mid":"0.064"}'))) as typeof fetch;
  await assert.rejects(createPolymarketFeed(REF, { fetcher: bad })(), /gamma: response is not JSON/);
});

test('feed: the published value is the rolling median of accepted readings', async () => {
  let now = 1000;
  let mid = '0.060';
  const f = (async (url: RequestInfo | URL) => (new URL(String(url)).host.startsWith('gamma')
    ? new Response(JSON.stringify([gammaRow({ outcomePrices: `["${mid}","0.9"]` })]))
    : new Response(JSON.stringify({ mid })))) as typeof fetch;
  const read = createPolymarketFeed(REF, { fetcher: f, clock: () => now, windowSeconds: 300 });
  assert.equal((await read()).priceMicros, '60000');
  now += 60; mid = '0.080';
  assert.equal((await read()).priceMicros, '70000');
  now += 60; mid = '0.062';
  assert.equal((await read()).priceMicros, '62000');
  now += 400; mid = '0.090';
  assert.equal((await read()).priceMicros, '90000');
});

test('readPolymarket and lookupPolymarket hit the documented URLs', async () => {
  const seen: string[] = [];
  const f = (async (url: RequestInfo | URL) => {
    seen.push(String(url));
    return new Response(JSON.stringify(new URL(String(url)).host.startsWith('gamma') ? [gammaRow()] : { mid: '0.064' }));
  }) as typeof fetch;
  const r = await readPolymarket(REF, f);
  assert.equal(r.priceMicros, '64000');
  assert.deepEqual(seen.sort(), [clobUrl('111'), gammaUrl(SLUG)].sort());
  assert.equal(gammaUrl(SLUG), `https://gamma-api.polymarket.com/markets?slug=${SLUG}`);
  assert.equal(clobUrl('111'), 'https://clob.polymarket.com/midpoint?token_id=111');
  assert.equal((await lookupPolymarket(SLUG, 'Yes', f)).tokenId, '111');
});

test('polymarketBand: symmetric in probability, inside (0,1), lower < 100 < upper', () => {
  const mid = polymarketBand(400_000n);
  assert.equal(mid.lowerE6, 50_000_000n);
  assert.equal(mid.upperE6, 150_000_000n);
  const low = polymarketBand(64_000n);
  assert.equal(low.dMicros, 54_000n); // clipped so p0 - d = 0.01
  assert.equal(low.lowerE6, (100_000_000n * 10_000n) / 64_000n);
  assert.equal(low.upperE6, (100_000_000n * 118_000n) / 64_000n);
  const high = polymarketBand(900_000n);
  assert.equal(high.dMicros, 90_000n); // 0.99 - 0.90
  for (const p of [30_000n, 64_000n, 400_000n, 635_000n, 900_000n, 970_000n]) {
    const b = polymarketBand(p);
    assert.ok(b.lowerE6 > 0n && b.lowerE6 < 100_000_000n && b.upperE6 > 100_000_000n, `band for ${p}`);
    assert.ok(b.upperE6 - b.lowerE6 > 0n);
  }
  assert.equal(polymarketBand(500_000n, 10).dMicros, 100_000n);
});

test('polymarketBand refuses odds too close to 0 or 1 and invalid inputs', () => {
  assert.throws(() => polymarketBand(20_000n), /too close/);
  assert.throws(() => polymarketBand(980_000n), /too close/);
  assert.throws(() => polymarketBand(0n), /inside \(0, 1\)/);
  assert.throws(() => polymarketBand(1_000_000n), /inside \(0, 1\)/);
});
