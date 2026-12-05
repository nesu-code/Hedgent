import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSignals, describeSignals } from '../src/agent/signals.js';

const base = {
  lowerE6: '80000000',
  upperE6: '120000000',
  expiry: 2000,
  now: 1000,
  budgetRemainingMicros: 5_000_000n,
};

test('band position, fair value and quote edge', () => {
  const s = computeSignals({
    ...base,
    history: [],
    indexE6: '110000000',
    longQuoteMicros: 760_000n,
    shortQuoteMicros: 260_000n,
  });
  assert.equal(s.bandPositionPct, 75);
  assert.equal(s.fairLongMicros, 750_000);
  assert.equal(s.fairShortMicros, 250_000);
  assert.equal(s.longEdgeMicros, 10_000);
  assert.equal(s.shortEdgeMicros, 10_000);
  assert.equal(s.secondsToExpiry, 1000);
  assert.equal(s.trendBps, null);
  assert.equal(s.volatilityBps, null);
});

test('index outside the band clamps; missing quote has no edge', () => {
  const s = computeSignals({ ...base, history: [], indexE6: '130000000' });
  assert.equal(s.bandPositionPct, 100);
  assert.equal(s.fairLongMicros, 1_000_000);
  assert.equal(s.longEdgeMicros, null);
  assert.equal(computeSignals({ ...base, now: 3000, history: [], indexE6: '70000000' }).secondsToExpiry, 0);
});

test('trend and volatility come from the history window', () => {
  const rising = [100, 102, 104, 106].map((v, i) => ({ observedAt: i, indexE6: String(v * 1e6) }));
  const s = computeSignals({ ...base, history: rising, indexE6: '106000000' });
  assert.equal(s.trendBps, 600);
  assert.ok(s.volatilityBps !== null && s.volatilityBps < 10, 'steady climb has low step volatility');

  const choppy = [100, 110, 95, 112].map((v, i) => ({ observedAt: i, indexE6: String(v * 1e6) }));
  const c = computeSignals({ ...base, history: choppy, indexE6: '112000000' });
  assert.ok(c.volatilityBps !== null && c.volatilityBps > 500);
});

test('rejects a degenerate band and describes signals as plain text', () => {
  assert.throws(() => computeSignals({ ...base, upperE6: '80000000', history: [], indexE6: '1' }), /band/);
  const text = describeSignals(computeSignals({ ...base, history: [], indexE6: '100000000' }));
  assert.match(text, /50% of the band/);
  assert.match(text, /Trend over the window: n\/a/);
});
