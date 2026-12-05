/**
 * Speculator strategy: a pure function of market signals and hard caps. Unlike
 * the hedger it carries no cost exposure; it takes a directional view from
 * momentum (trend beyond a threshold) or mean reversion (index stretched to a
 * band edge) and buys that side only while the maker's quote is cheap enough.
 */
import type { MarketSignals } from './signals.js';
import type { Side } from './policy.js';

const MICROS = 1_000_000;

export interface SpeculatorConfig {
  /** Trend (bps over the lookback window) at or beyond which the speculator follows momentum. */
  momentumBps: number;
  /** With no momentum, fade the index when it sits at or beyond this distance from band centre (percent points). */
  reversionPct: number;
  /** Largest quote edge over fair value (micro-USDC per claim) it will pay. */
  maxEdgeMicros: number;
  maxOrderMicros: number;
  budgetMicros: number;
  cooldownSeconds: number;
}

export interface SpeculatorContext {
  now: number;
  /** Unix seconds of the last fill in this market; null if none. */
  lastTradeAt: number | null;
  spentMicros: number;
}

export interface Speculation {
  side: Side;
  units: number;
  reason: string;
}

/** The side the speculator wants, or null when it has no view. */
export function pickView(
  s: MarketSignals,
  cfg: Pick<SpeculatorConfig, 'momentumBps' | 'reversionPct'>
): { side: 'LONG' | 'SHORT'; basis: string } | null {
  if (s.trendBps !== null && Math.abs(s.trendBps) >= cfg.momentumBps) {
    return { side: s.trendBps > 0 ? 'LONG' : 'SHORT', basis: `momentum ${s.trendBps} bps` };
  }
  const stretch = s.bandPositionPct - 50;
  if (Math.abs(stretch) >= cfg.reversionPct) {
    return { side: stretch > 0 ? 'SHORT' : 'LONG', basis: `mean reversion from ${s.bandPositionPct}% of band` };
  }
  return null;
}

export function decideSpeculation(s: MarketSignals, cfg: SpeculatorConfig, ctx: SpeculatorContext): Speculation {
  const hold = (reason: string): Speculation => ({ side: 'HOLD', units: 0, reason });

  if (ctx.lastTradeAt !== null && ctx.now - ctx.lastTradeAt < cfg.cooldownSeconds) return hold('market cooldown');
  const view = pickView(s, cfg);
  if (!view) return hold('no momentum or reversion signal');

  const edge = view.side === 'LONG' ? s.longEdgeMicros : s.shortEdgeMicros;
  if (edge === null) return hold(`${view.side} has no quote`);
  if (edge > cfg.maxEdgeMicros) return hold(`${view.basis} favours ${view.side} but edge ${edge} exceeds ${cfg.maxEdgeMicros}`);

  const price = (view.side === 'LONG' ? s.fairLongMicros : s.fairShortMicros) + edge;
  if (price <= 0) return hold('non-positive quote price');
  const spend = Math.min(cfg.maxOrderMicros, cfg.budgetMicros - ctx.spentMicros);
  const units = Math.floor(spend / price);
  if (units < 1) return hold(`budget or order cap below one claim at ${price}`);
  return { side: view.side, units, reason: `${view.basis}; ${view.side} edge ${edge} within ${cfg.maxEdgeMicros}; ${units} x ${price / MICROS} USDC` };
}
