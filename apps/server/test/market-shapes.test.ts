import { test } from 'node:test';
import assert from 'node:assert/strict';
import { risesFairAt, tailBand, thresholdSpec } from '../src/market/shapes.js';
import { computeIndexE6, createSnapshot, manifestDigest, parseManifest } from '../src/benchmark/index.js';
import { priceInfo } from '../src/market/price.js';

test('tail band: 98/140 makes Rises a ~21x long shot and Falls the expensive side', () => {
  const t = tailBand(98, 140);
  assert.equal(t.lowerE6, 98_000_000n);
  assert.equal(t.upperE6, 140_000_000n);
  assert.ok(Math.abs(t.risesFair - 2 / 42) < 1e-9);
  assert.equal(t.cheapSide, 'Rises');
  assert.ok(t.cheapMultiple > 20 && t.cheapMultiple < 22);
  // the mirror image: Falls is the long shot
  const m = tailBand(60, 102);
  assert.equal(m.cheapSide, 'Falls');
  assert.ok(Math.abs(m.cheapFair - 2 / 42) < 1e-9);
  // a symmetric band stays an ordinary 2x market
  assert.equal(tailBand(75, 125).cheapMultiple, 2);
});

test('tail band validation', () => {
  assert.throws(() => tailBand(100, 140), /lower < 100 < upper/);
  assert.throws(() => tailBand(98, 100), /lower < 100 < upper/);
  assert.throws(() => tailBand(105, 140), /lower < 100 < upper/);
  assert.throws(() => tailBand(Number.NaN, 140), /must be numbers/);
  assert.throws(() => tailBand(0, 140), /at least 1/);
  assert.throws(() => tailBand(99, 400), /at most 300/);
  assert.throws(() => tailBand(99, 101), /too narrow/);
  assert.throws(() => tailBand(5, 300), /too wide/);
  // 99.5 / 140: Rises would open at $0.0123, a 81x claim
  assert.throws(() => tailBand(99.5, 140), /below the \$0.02 minimum/);
  assert.throws(() => tailBand(60, 100.5), /below the \$0.02 minimum/);
  assert.doesNotThrow(() => tailBand(99, 140));
});

const BTC = { minUsd: 1000, maxUsd: 10_000_000 };

test('threshold: strike becomes index 100, band is 100 +/- 0.5% by default', () => {
  const t = thresholdSpec(44_000, 43_900_000_000n, BTC);
  assert.equal(t.strikeMicros, '44000000000');
  assert.equal(t.lowerE6, 99_500_000n);
  assert.equal(t.upperE6, 100_500_000n);
  assert.ok(t.lowerE6 < 100_000_000n && 100_000_000n < t.upperE6, 'baseline strictly inside the band');
  // spot 43,900 is 0.2273% under 44,000, so the index opens at 99.7727
  assert.equal(t.openingIndexE6, 99_772_727n);
  assert.ok(Math.abs(t.distancePct - 0.2278) < 0.01);
  const fair = risesFairAt(t.openingIndexE6, t.lowerE6, t.upperE6);
  assert.ok(fair > 0.25 && fair < 0.3, `Yes fair ${fair}`);
  const wide = thresholdSpec(44_000, 43_900_000_000n, BTC, { widthPct: 2 });
  assert.equal(wide.lowerE6, 98_000_000n);
  assert.equal(wide.upperE6, 102_000_000n);
});

test('threshold validation: width limits, price bounds, 15% rule with --force', () => {
  assert.throws(() => thresholdSpec(44_000, 43_900_000_000n, BTC, { widthPct: 0.05 }), /between 0.1 and 5/);
  assert.throws(() => thresholdSpec(44_000, 43_900_000_000n, BTC, { widthPct: 6 }), /between 0.1 and 5/);
  assert.throws(() => thresholdSpec(10, 43_900_000_000n, BTC), /USD price between/);
  assert.throws(() => thresholdSpec(Number.NaN, 43_900_000_000n, BTC), /USD price between/);
  assert.throws(() => thresholdSpec(52_000, 43_900_000_000n, BTC), /18\.\d% from spot.*--force/);
  assert.throws(() => thresholdSpec(36_000, 43_900_000_000n, BTC), /from spot/);
  const forced = thresholdSpec(52_000, 43_900_000_000n, BTC, { force: true });
  assert.equal(risesFairAt(forced.openingIndexE6, forced.lowerE6, forced.upperE6), 0);
  assert.doesNotThrow(() => thresholdSpec(50_000, 43_900_000_000n, BTC)); // 13.9%
});

const base = {
  v: 3, underlying: 'btc-usd', seriesId: 'btc-above-44k', mode: 'live', modelSku: 'unused (single-asset index)',
  llmSource: 'https://github.com/nesu-code/Hedgent', gpuSku: 'BTC/USD spot per BTC', gpuSource: 'https://api.coinbase.com/v2/prices/BTC-USD/spot',
  inputTokens: 1000, outputTokens: 500, baselineInputRateMicros: '1', baselineOutputRateMicros: '1',
  baselineGpuHourlyMicros: '44000000000', expiry: 2_000_000_000, observationWindowSeconds: 3600, maxAgeSeconds: 86_400,
  lowerE6: '99500000', upperE6: '100500000',
};

test('threshold manifest: freezes the strike, hash differs from the same manifest without it, index math is price / strike', () => {
  const plain = parseManifest(base);
  const th = parseManifest({ ...base, threshold: { strikeMicros: '44000000000' } });
  assert.deepEqual(th.threshold, { strikeMicros: '44000000000' });
  assert.equal(plain.threshold, undefined);
  assert.ok(!('threshold' in plain), 'an ordinary market has no threshold key, so existing hashes cannot change');
  assert.notEqual(manifestDigest(th), manifestDigest(plain));
  // the same observation prices both the same way: index = 100 * price / baseline
  const obs = (price: string) => ({ observedAt: 1_999_999_000, sourceObservedAt: 1_999_999_000, inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: price });
  assert.equal(computeIndexE6(th, obs('44000000000')), '100000000');
  assert.equal(computeIndexE6(th, obs('44220000000')), '100500000'); // +0.5%: the Yes claim is fully paid
  assert.equal(computeIndexE6(th, obs('43780000000')), '99500000'); // -0.5%: pays nothing
  assert.equal(computeIndexE6(th, obs('46200000000')), '105000000');
  const snap = createSnapshot(th, obs('44110000000'), 1_999_999_100);
  assert.equal(snap.indexE6, '100250000');
  assert.match(snap.canonicalSnapshot, /baselinePriceMicros":"44000000000"/);
});

test('threshold manifest guards: strike must be the baseline and the band must straddle 100', () => {
  assert.throws(() => parseManifest({ ...base, threshold: { strikeMicros: '43000000000' } }), /must equal baselineGpuHourlyMicros/);
  assert.throws(() => parseManifest({ ...base, lowerE6: '100100000', upperE6: '101000000', threshold: { strikeMicros: '44000000000' } }), /straddle index 100/);
  assert.throws(() => parseManifest({ ...base, threshold: { strikeMicros: '44000000000', extra: 1 } }), /unexpected keys/);
  assert.throws(() => parseManifest({ ...base, threshold: true }), /must be an object/);
  assert.throws(() => parseManifest({ ...base, v: 2, llmPercent: 0, underlying: undefined, threshold: { strikeMicros: '44000000000' } }), /only valid on a v3/);
});

test('API price view of a threshold market shows prices around the strike', () => {
  const p = priceInfo('btc-usd', 'BTC/USD', '44000000000', '99772727', '99500000', '100500000');
  assert.ok(p);
  assert.equal(p.baseline, 44000);
  assert.equal(p.lower, 43780);
  assert.equal(p.upper, 44220);
  assert.equal(Math.round(p.current ?? 0), 43900);
});

test('usd-idr tail band 95-111: Rises opens at about 0.31 (a 3.2x best case), band about Rp 17,500 to 20,400', () => {
  const t = tailBand(95, 111);
  assert.equal(t.cheapSide, 'Rises');
  assert.ok(Math.abs(t.risesFair - 0.3125) < 1e-9);
  assert.ok(Math.abs(t.cheapMultiple - 3.2) < 1e-9);
  assert.equal(risesFairAt(100_000_000n, t.lowerE6, t.upperE6), 0.3125);
  const rp = (e6: bigint) => Math.round((18_400 * Number(e6)) / 1e8);
  assert.equal(rp(t.lowerE6), 17_480);
  assert.equal(rp(t.upperE6), 20_424);
});
