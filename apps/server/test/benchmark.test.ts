import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseManifest,
  parseObservation,
  createSnapshot,
  canonicalJson,
  manifestDigest,
  computeIndexE6,
} from '../src/benchmark/index.js';
import { openState } from '../src/state/db.js';
import {
  initBenchmarkStore,
  stageSnapshot,
  attachSnapshotAnchor,
  readManifest,
  readSnapshot,
  latestAnchoredSnapshot,
} from '../src/benchmark/store.js';

const manifestInput = {
  v: 1,
  seriesId: 'hedgent-ai-cost-v1',
  mode: 'live',
  modelSku: 'gpt-5-mini',
  llmSource: 'https://openai.com/api/pricing/',
  gpuSku: 'h100',
  gpuSource: 'https://example.com/gpu-pricing',
  inputTokens: 1000,
  outputTokens: 500,
  baselineInputRateMicros: '250000',
  baselineOutputRateMicros: '2000000',
  baselineGpuHourlyMicros: '2000000',
  expiry: 1_800_000_000,
  observationWindowSeconds: 3600,
  maxAgeSeconds: 3600,
  lowerE6: '80000000',
  upperE6: '120000000',
} as const;

const NOW = 1_750_000_000;

function liveObservation(overrides: Record<string, unknown> = {}) {
  return {
    observedAt: NOW - 60,
    sourceObservedAt: NOW - 120,
    inputRateMicros: '250000',
    outputRateMicros: '2000000',
    gpuHourlyMicros: '2000000',
    ...overrides,
  };
}

test('parseManifest accepts a valid manifest and reconstructs typed keys only', () => {
  const m = parseManifest({ ...manifestInput });
  assert.equal(m.seriesId, 'hedgent-ai-cost-v1');
  assert.equal(m.mode, 'live');
});

test('parseManifest rejects slugs, non-https sources, inverted bounds, extras', () => {
  assert.throws(() => parseManifest({ ...manifestInput, seriesId: 'Bad_Slug' }), TypeError);
  assert.throws(() => parseManifest({ ...manifestInput, llmSource: 'http://insecure.example.com' }), TypeError);
  assert.throws(() => parseManifest({ ...manifestInput, lowerE6: '1200000', upperE6: '800000' }), TypeError);
  assert.throws(() => parseManifest({ ...manifestInput, upperE6: manifestInput.lowerE6 }), TypeError);
  assert.throws(() => parseManifest({ ...manifestInput, unexpected: true }), TypeError);
  assert.throws(() => parseManifest({ ...manifestInput, baselineInputRateMicros: '0' }), TypeError);
  assert.throws(() => parseManifest({ ...manifestInput, baselineInputRateMicros: '0250000' }), TypeError);
  assert.throws(() => parseManifest({ ...manifestInput, maxAgeSeconds: 86401 }), TypeError);
});

test('baseline-equal observation produces index 100 at six-decimal precision', () => {
  const m = parseManifest({ ...manifestInput });
  const obs = parseObservation(liveObservation());
  assert.equal(computeIndexE6(m, obs), '100000000');
});

test('integer math floors exactly once at the final division', () => {
  const m = parseManifest({
    ...manifestInput,
    baselineInputRateMicros: '333333',
    baselineOutputRateMicros: '777777',
    baselineGpuHourlyMicros: '1111111',
  });
  const obs = parseObservation(liveObservation({
    inputRateMicros: '333334',
    outputRateMicros: '777778',
    gpuHourlyMicros: '1111112',
  }));
  const llm = 333334n * 1000n + 777778n * 500n;
  const llmBase = 333333n * 1000n + 777777n * 500n;
  const expected = (100_000_000n * (60n * llm * 1111111n + 40n * 1111112n * llmBase)) / (100n * llmBase * 1111111n);
  assert.equal(computeIndexE6(m, obs), expected.toString());
});

test('live freshness rules: ordering and max age enforced both ways', () => {
  const m = parseManifest({ ...manifestInput });
  assert.doesNotThrow(() => createSnapshot(m, parseObservation(liveObservation()), NOW));
  assert.throws(() => createSnapshot(m, parseObservation(liveObservation({ sourceObservedAt: NOW - 30 })), NOW), /sourceObservedAt/);
  assert.throws(() => createSnapshot(m, parseObservation(liveObservation({ observedAt: NOW - 3601 })), NOW), /stale/);
  assert.throws(() => createSnapshot(m, parseObservation(liveObservation({ sourceObservedAt: NOW - 3601 })), NOW), /stale/);
  assert.throws(() => createSnapshot(m, parseObservation(liveObservation({ observedAt: NOW + 60 })), NOW), /future/);
});

test('replay mode: strict source precedence, run freshness still enforced', () => {
  const m = parseManifest({ ...manifestInput, mode: 'replay' });
  // replay of a historical window observed recently
  const ok = parseObservation({ ...liveObservation(), sourceObservedAt: NOW - 600, observedAt: NOW - 300 });
  assert.doesNotThrow(() => createSnapshot(m, ok, NOW));
  // equal timestamps are rejected in replay but allowed in live
  const equal = parseObservation({ ...liveObservation(), sourceObservedAt: NOW - 300, observedAt: NOW - 300 });
  assert.throws(() => createSnapshot(m, equal, NOW), /replay/);
  const mLive = parseManifest({ ...manifestInput, mode: 'live' });
  assert.doesNotThrow(() => createSnapshot(mLive, equal, NOW));
  // replay cannot use a stale run even with valid ordering
  const stale = parseObservation({ ...liveObservation(), observedAt: NOW - 3601, sourceObservedAt: NOW - 3700 });
  assert.throws(() => createSnapshot(m, stale, NOW), /stale/);
});

test('canonicalJson sorts keys recursively, keeps arrays ordered, rejects floats', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
  assert.equal(canonicalJson([3, 1, 2]), '[3,1,2]');
  assert.throws(() => canonicalJson({ x: 1.5 }), TypeError);
  assert.throws(() => canonicalJson({ x: undefined }), TypeError);
  assert.throws(() => canonicalJson({ x: 10n }), TypeError);
});

test('manifest digest is stable across key ordering and input construction', () => {
  const a = parseManifest({ ...manifestInput });
  const shuffled = Object.fromEntries(Object.entries({ ...manifestInput }).reverse());
  const b = parseManifest(shuffled);
  assert.equal(manifestDigest(a), manifestDigest(b));
  assert.match(manifestDigest(a), /^0x[0-9a-f]{64}$/);
});

test('snapshot hash stable: same inputs same evidence hash, canonical doc reproducible', () => {
  const m = parseManifest({ ...manifestInput });
  const obs = parseObservation(liveObservation());
  const s1 = createSnapshot(m, obs, NOW);
  const s2 = createSnapshot(m, obs, NOW);
  assert.equal(s1.evidenceHash, s2.evidenceHash);
  const evidence = JSON.parse(s1.canonicalSnapshot);
  assert.equal(evidence.retrieval, 'operator-recorded');
  assert.equal(evidence.v, 1);
  assert.equal(evidence.indexE6, s1.indexE6);
  assert.equal(typeof evidence.llmWeightedNumerator, 'string');
  assert.equal(evidence.sources.llm.url, manifestInput.llmSource);
});

function memDb() {
  const db = openState(':memory:');
  initBenchmarkStore(db);
  return db;
}

function stagedPair(mode: 'live' | 'replay' = 'live') {
  const m = parseManifest({ ...manifestInput, mode });
  const obs = parseObservation(mode === 'live' ? liveObservation() : { ...liveObservation(), sourceObservedAt: NOW - 600, observedAt: NOW - 300 });
  const snapshot = createSnapshot(m, obs, NOW);
  return { m, snapshot };
}

test('store: stage once, exact retry false, conflicting slot throws, manifest frozen', () => {
  const db = memDb();
  const { m, snapshot } = stagedPair();
  assert.equal(stageSnapshot(db, m, snapshot), true);
  assert.equal(stageSnapshot(db, m, snapshot), false, 'exact retry is a safe no-op');

  const tampered = parseManifest({ ...manifestInput, baselineGpuHourlyMicros: '2100000' });
  const obs2 = parseObservation(liveObservation({ observedAt: NOW - 30 }));
  const clash = createSnapshot(tampered, obs2, NOW);
  assert.throws(() => stageSnapshot(db, tampered, clash), /frozen|conflict/);
});

test('store: anchor attaches once, CAS failure throws, reads respect anchoring', () => {
  const db = memDb();
  const { m, snapshot } = stagedPair();
  stageSnapshot(db, m, snapshot);

  assert.equal(latestAnchoredSnapshot(db), null, 'unanchored never official');
  assert.equal(readSnapshot(db, snapshot.evidenceHash)?.anchor, null);

  const anchor = { topicId: '0.0.123', sequence: '7', transactionId: '0.0.1-1700000000-000000001' };
  attachSnapshotAnchor(db, snapshot.evidenceHash, anchor);
  assert.throws(() => attachSnapshotAnchor(db, snapshot.evidenceHash, anchor), /anchor/);

  const latest = latestAnchoredSnapshot(db);
  assert.equal(latest?.evidenceHash, snapshot.evidenceHash);
  assert.equal(latest?.anchor.sequence, '7');
  assert.equal(latestAnchoredSnapshot(db, 'other-series'), null);
  assert.equal(readManifest(db, m.seriesId)?.seriesId, m.seriesId);
  assert.equal(readManifest(db, 'nope'), null);
});

test('live and replay series never mix: separate series ids, separate manifests', () => {
  const db = memDb();
  const live = stagedPair('live');
  stageSnapshot(db, live.m, live.snapshot);
  const replayInput = { ...manifestInput, seriesId: 'hedgent-ai-cost-v1-replay', mode: 'replay' as const };
  const rm = parseManifest(replayInput);
  const robs = parseObservation({ ...liveObservation(), sourceObservedAt: NOW - 600, observedAt: NOW - 300 });
  const rsnap = createSnapshot(rm, robs, NOW);
  assert.equal(stageSnapshot(db, rm, rsnap), true);
  assert.equal(rsnap.mode, 'replay');
  assert.notEqual(rsnap.manifestHash, live.snapshot.manifestHash);
});

test('gold evidence says PAXG is tokenized gold used as a proxy, in its units', () => {
  const m = parseManifest({ ...manifestInput, v: 3, underlying: 'paxg-usd', gpuSku: 'PAXG/USD, tokenized gold, a proxy for the gold price',
    baselineGpuHourlyMicros: '3750000000', lowerE6: '95000000', upperE6: '105000000' });
  const obs = { observedAt: NOW - 10, sourceObservedAt: NOW - 10, inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: '3787500000',
    gpuQuotes: [{ source: 'coinbase', micros: '3787500000' }] };
  assert.equal(computeIndexE6(m, obs), '101000000');
  const canon = JSON.parse(createSnapshot(m, obs, NOW).canonicalSnapshot);
  assert.equal(canon.underlying, 'paxg-usd');
  assert.equal(canon.underlyingLabel, 'PAXG/USD, tokenized gold, a proxy for the gold price');
  assert.equal(canon.sources.price.units, 'micro-usd-per-paxg');
  assert.match(canon.sources.price.sku, /proxy for the gold price/);
});

test('v3 spot manifest indexes on one price and labels its evidence with the real units', () => {
  const m = parseManifest({ ...manifestInput, v: 3, underlying: 'hbar-usd', baselineGpuHourlyMicros: '50000', lowerE6: '75000000', upperE6: '125000000' });
  const obs = { observedAt: NOW - 10, sourceObservedAt: NOW - 10, inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: '55000',
    gpuQuotes: [{ source: 'coinbase', micros: '55000' }] };
  assert.equal(computeIndexE6(m, obs), '110000000');
  const canon = JSON.parse(createSnapshot(m, obs, NOW).canonicalSnapshot);
  assert.equal(canon.underlying, 'hbar-usd');
  assert.equal(canon.observation.priceMicros, '55000');
  assert.equal(canon.sources.price.units, 'micro-usd-per-hbar');
  assert.equal(canon.observation.gpuHourlyMicros, undefined);
  assert.equal(canon.sources.gpu, undefined);
  assert.throws(() => parseManifest({ ...manifestInput, v: 3 }), /unexpected keys|missing key/);
  assert.throws(() => parseManifest({ ...manifestInput, v: 3, underlying: 'doge-usd' }), /underlying/);
});
