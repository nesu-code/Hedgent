import assert from 'node:assert/strict';
import test from 'node:test';
import { decideSpeculation, type SpeculatorConfig } from '../src/agent/speculator.js';
import type { MarketSignals } from '../src/agent/signals.js';

const cfg: SpeculatorConfig = { momentumBps: 100, reversionPct: 30, maxEdgeMicros: 15_000, maxOrderMicros: 2_000_000, budgetMicros: 5_000_000, cooldownSeconds: 600 };
const ctx = { now: 10_000, lastTradeAt: null, spentMicros: 0 };
const sig = (o: Partial<MarketSignals>): MarketSignals => ({
  bandPositionPct: 50, trendBps: 0, volatilityBps: 10, secondsToExpiry: 900,
  fairLongMicros: 500_000, fairShortMicros: 500_000, longEdgeMicros: 10_000, shortEdgeMicros: 10_000,
  observationCount: 12, budgetRemainingMicros: 5_000_000, ...o,
});

test('momentum up with a cheap LONG buys LONG', () => {
  const d = decideSpeculation(sig({ trendBps: 250 }), cfg, ctx);
  assert.equal(d.side, 'LONG');
  assert.equal(d.units, 3); // 2_000_000 / 510_000
});

test('momentum down buys SHORT; mean reversion fades a stretched index', () => {
  assert.equal(decideSpeculation(sig({ trendBps: -250 }), cfg, ctx).side, 'SHORT');
  assert.equal(decideSpeculation(sig({ bandPositionPct: 90 }), cfg, ctx).side, 'SHORT');
});

test('wide edge or no view holds', () => {
  assert.equal(decideSpeculation(sig({ trendBps: 250, longEdgeMicros: 40_000 }), cfg, ctx).side, 'HOLD');
  assert.equal(decideSpeculation(sig({}), cfg, ctx).side, 'HOLD');
  assert.equal(decideSpeculation(sig({ trendBps: 250, longEdgeMicros: null }), cfg, ctx).side, 'HOLD');
});

test('caps: order size, remaining budget, cooldown', () => {
  const up = sig({ trendBps: 250 });
  assert.equal(decideSpeculation(up, { ...cfg, maxOrderMicros: 600_000 }, ctx).units, 1);
  assert.equal(decideSpeculation(up, cfg, { ...ctx, spentMicros: 4_800_000 }).side, 'HOLD');
  assert.equal(decideSpeculation(up, cfg, { ...ctx, lastTradeAt: 9_700 }).side, 'HOLD');
  assert.equal(decideSpeculation(up, cfg, { ...ctx, lastTradeAt: 9_000 }).side, 'LONG');
});
