import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describePerp, fetchPerpContext, parsePerpContext, perpCoinFor, resetPerpCache } from '../src/agent/perp-context.js';

const BODY = [
  { universe: [{ name: 'BTC' }, { name: 'ETH' }, { name: 'HBAR' }] },
  [
    { funding: '0.0000130', openInterest: '51000', markPx: '44015.5', oraclePx: '44000', dayNtlVlm: '1' },
    { funding: '-0.00002', openInterest: '1000000', markPx: '1400', oraclePx: '1400' },
    { funding: '0', openInterest: '1', markPx: '0.05', oraclePx: '0.05' },
  ],
];

const ok = (body: unknown): typeof fetch => (async () => new Response(JSON.stringify(body), { status: 200 })) as typeof fetch;

test('parse: funding, annualisation, USD open interest and mark/oracle gap', () => {
  const p = parsePerpContext(BODY, 'BTC');
  assert.equal(p.fundingPctPerHour, 0.0013);
  assert.ok(Math.abs(p.fundingPctAnnualised - 11.388) < 1e-9); // 0.0000130 * 24 * 365 * 100
  assert.ok(Math.abs(p.openInterestUsd - 51000 * 44015.5) < 1e-3);
  assert.ok(Math.abs(p.markOracleGapPct - (15.5 / 44000) * 100) < 1e-9);
  assert.equal(parsePerpContext(BODY, 'ETH').fundingPerHour, -0.00002);
});

test('parse: missing coin and malformed bodies throw', () => {
  assert.throws(() => parsePerpContext(BODY, 'PAXG'), /no PAXG/);
  assert.throws(() => parsePerpContext({}, 'BTC'), /shape/);
  assert.throws(() => parsePerpContext([{ universe: [{ name: 'BTC' }] }, [{ funding: 'x', openInterest: '1', markPx: '1', oraclePx: '1' }]], 'BTC'), /finite/);
  assert.throws(() => parsePerpContext([{ universe: [{ name: 'BTC' }] }, [{ funding: '0', openInterest: '1', markPx: '0', oraclePx: '1' }]], 'BTC'), /non-positive/);
});

test('describe: one plain line with sign and who pays', () => {
  const line = describePerp(parsePerpContext(BODY, 'BTC'));
  assert.match(line, /^Perp positioning \(Hyperliquid BTC\): funding \+0\.0013%\/h \(\+11\.4% annualised, longs pay shorts\), open interest \$2\.24B/);
  assert.doesNotMatch(line, /\n/);
  assert.match(describePerp(parsePerpContext(BODY, 'ETH')), /shorts pay longs/);
});

test('coin mapping: btc, eth, hbar, gold only', () => {
  assert.deepEqual(['btc-usd', 'eth-usd', 'hbar-usd', 'paxg-usd'].map(perpCoinFor), ['BTC', 'ETH', 'HBAR', 'PAXG']);
  assert.equal(perpCoinFor('usdt-usd'), null);
  assert.equal(perpCoinFor('polymarket'), null);
  assert.equal(perpCoinFor(undefined), null);
});

test('fetch: success is cached for 60s, then refetched', async () => {
  resetPerpCache();
  let calls = 0;
  let t = 1_000_000;
  const f = (async () => { calls++; return new Response(JSON.stringify(BODY)); }) as typeof fetch;
  assert.equal((await fetchPerpContext('BTC', f, () => t))?.coin, 'BTC');
  assert.equal((await fetchPerpContext('ETH', f, () => t + 59_000))?.coin, 'ETH');
  assert.equal(calls, 1);
  await fetchPerpContext('BTC', f, () => t + 60_000);
  assert.equal(calls, 2);
});

test('fetch: failures return null, never throw', async () => {
  resetPerpCache();
  assert.equal(await fetchPerpContext(null, ok(BODY)), null);
  assert.equal(await fetchPerpContext('BTC', (async () => { throw new Error('boom'); }) as typeof fetch), null);
  assert.equal(await fetchPerpContext('BTC', (async () => new Response('x', { status: 500 })) as typeof fetch), null);
  assert.equal(await fetchPerpContext('BTC', ok({ nope: 1 })), null);
  assert.equal(await fetchPerpContext('PAXG', ok(BODY)), null);
  const hang = ((_u: unknown, init?: RequestInit) => new Promise((_r, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('timeout'))))) as typeof fetch;
  const started = Date.now();
  resetPerpCache();
  assert.equal(await fetchPerpContext('BTC', hang), null);
  assert.ok(Date.now() - started < 6_000, 'aborts at the short timeout');
});
