import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPolymarketSpec, validatePolymarketArgs, type PolymarketArgs } from '../src/market/polymarket-spec.js';
import { parseManifest } from '../src/benchmark/index.js';
import { POLYMARKET_FORMULA, type GammaOutcome } from '../src/benchmark/polymarket.js';

const NOW = 1_800_000_000;
const args = (over: Partial<PolymarketArgs> = {}): PolymarketArgs => ({
  slug: 'will-satoshi-move-any-bitcoin-in-2026', durationSeconds: 3600, settleWindowSeconds: 1200, now: NOW, ...over,
});
const market = (over: Partial<GammaOutcome> = {}): GammaOutcome => ({
  question: 'Will Satoshi move any Bitcoin in 2026?', tokenId: '111', price: 0.064, endDate: NOW + 86_400 * 30, active: true, closed: false, ...over,
});
const reading = { priceMicros: '64000', quotes: [{ source: 'gamma', micros: '64000' }, { source: 'clob', micros: '64000' }], failures: [], observedAt: NOW };

test('argument validation: slug required and well formed, outcome and band bounded', () => {
  assert.deepEqual(validatePolymarketArgs(args()), { slug: 'will-satoshi-move-any-bitcoin-in-2026', outcome: 'Yes', bandPoints: 20 });
  assert.throws(() => validatePolymarketArgs(args({ slug: undefined })), /--pm-slug is required/);
  assert.throws(() => validatePolymarketArgs(args({ slug: 'Has Spaces' })), /--pm-slug must be/);
  assert.throws(() => validatePolymarketArgs(args({ slug: 'a/../b' })), /--pm-slug must be/);
  assert.throws(() => validatePolymarketArgs(args({ outcome: '' })), /--outcome/);
  assert.throws(() => validatePolymarketArgs(args({ bandPoints: 0 })), /probability points/);
  assert.throws(() => validatePolymarketArgs(args({ bandPoints: 50 })), /probability points/);
  assert.equal(validatePolymarketArgs(args({ outcome: 'No', bandPoints: 10 })).outcome, 'No');
});

test('builds a spec whose manifest the parser accepts and whose band is in range', () => {
  const spec = buildPolymarketSpec(args(), market(), reading);
  assert.equal(spec.underlying, 'polymarket');
  assert.equal(spec.polymarket?.tokenId, '111');
  assert.equal(spec.polymarket?.formula, POLYMARKET_FORMULA);
  assert.equal(spec.reading.gpuHourlyMicros, '64000');
  assert.ok(spec.lowerE6 < 100_000_000n && spec.upperE6 > 100_000_000n && spec.lowerE6 > 0n);
  const m = parseManifest({
    v: 3, underlying: spec.underlying, polymarket: spec.polymarket, seriesId: 'pm-1', ...spec.labels, inputTokens: 1000, outputTokens: 500,
    baselineInputRateMicros: '1', baselineOutputRateMicros: '1', baselineGpuHourlyMicros: spec.reading.gpuHourlyMicros,
    expiry: NOW + 3600, observationWindowSeconds: 600, maxAgeSeconds: 1800, lowerE6: spec.lowerE6.toString(), upperE6: spec.upperE6.toString(),
  });
  assert.equal(m.polymarket?.slug, 'will-satoshi-move-any-bitcoin-in-2026');
  assert.ok(spec.labels.gpuSku.length <= 128);
  assert.equal(spec.labels.gpuSource, 'https://gamma-api.polymarket.com/markets?slug=will-satoshi-move-any-bitcoin-in-2026');
});

test('refuses a Polymarket market that ends before our expiry plus the settlement window', () => {
  const ok = NOW + 3600 + 1200;
  assert.doesNotThrow(() => buildPolymarketSpec(args(), market({ endDate: ok }), reading));
  assert.throws(() => buildPolymarketSpec(args(), market({ endDate: ok - 1 }), reading), /before our expiry plus settlement window/);
  assert.throws(() => buildPolymarketSpec(args(), market({ endDate: null }), reading), /no end date/);
});

test('refuses closed markets and odds too close to 0 or 1', () => {
  assert.throws(() => buildPolymarketSpec(args(), market({ closed: true }), reading), /closed or inactive/);
  assert.throws(() => buildPolymarketSpec(args(), market({ active: false }), reading), /closed or inactive/);
  assert.throws(() => buildPolymarketSpec(args(), market(), { ...reading, priceMicros: '15000' }), /too close/);
});
