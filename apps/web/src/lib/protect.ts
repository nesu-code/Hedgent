/**
 * Outcome-first sizing for the Protect flow. Pure functions of market data.
 *
 * Each claim pays up to $1, and only while the final price travels across the
 * whole band (lower to upper). So V dollars of exposure to the price needs about
 * V * bandWidth claims, where bandWidth = (upper - lower) / baseline: a $100
 * exposure on a band that spans 30% of the opening price is hedged by ~30 claims.
 */
import type { ClaimSide, Market } from './api';
import { band, indexValue, usd } from './market';
import { fmtLevel, priceOf } from './price';

/** One signed quote covers at most this many claims (the order panel's own cap). */
export const MAX_QUOTE_UNITS = 100;
export const DEFAULT_EXPOSURE = 100;
export const MIN_EXPOSURE = 1;

/** Band width as a fraction of the opening price (or of the 100 index when a market has no price). */
export function bandWidth(m: Market): number {
  const info = priceOf(m);
  if (info && info.baseline > 0) return (info.upper - info.lower) / info.baseline;
  const { lower, upper } = band(m);
  return (upper - lower) / 100;
}

export interface ProtectSize {
  claims: number;
  /** True when the wanted claims exceed one quote and were cut to MAX_QUOTE_UNITS. */
  capped: boolean;
  /** Exposure in USD that MAX_QUOTE_UNITS claims cover, rounded. */
  coveredUsd: number;
}

/** "Win up to $X" mode: every claim pays at most $1, so X dollars of best case is X claims. */
export function winSize(targetUsd: number, width: number): ProtectSize {
  const wanted = Math.max(1, Math.round(targetUsd));
  return { claims: Math.min(MAX_QUOTE_UNITS, wanted), capped: wanted > MAX_QUOTE_UNITS, coveredUsd: width > 0 ? Math.round(MAX_QUOTE_UNITS / width) : 0 };
}

export function protectSize(exposureUsd: number, width: number): ProtectSize {
  const wanted = Math.max(1, Math.round(exposureUsd * width));
  return { claims: Math.min(MAX_QUOTE_UNITS, wanted), capped: wanted > MAX_QUOTE_UNITS, coveredUsd: width > 0 ? Math.round(MAX_QUOTE_UNITS / width) : 0 };
}

/** Rises payout per claim at an index level: the contract's linear ramp, clamped to $0..$1. Falls is the complement. */
export function payoutAt(m: Market, side: ClaimSide, idx: number): number {
  const { lower, upper } = band(m);
  const rises = idx <= lower ? 0 : idx >= upper ? 1 : (idx - lower) / (upper - lower);
  return side === 'LONG' ? rises : 1 - rises;
}

export interface PayoutRow { key: string; level: string; note: string; receive: string }

/** What `claims` claims pay at the band's lower end, midpoint, the latest reading and the upper end, sorted by price. */
export function payoutRows(m: Market, side: ClaimSide, claims: number): PayoutRow[] {
  const { lower, upper } = band(m);
  const now = indexValue(m);
  const points: { key: string; idx: number; note: string }[] = [
    { key: 'lower', idx: lower, note: 'lower end' },
    { key: 'mid', idx: (lower + upper) / 2, note: 'midpoint' },
    { key: 'upper', idx: upper, note: 'upper end' },
  ];
  if (now !== null) points.push({ key: 'now', idx: now, note: 'now' });
  return points
    .sort((a, b) => a.idx - b.idx)
    .map((p) => ({ key: p.key, level: fmtLevel(m, p.idx), note: p.note, receive: usd(payoutAt(m, side, p.idx) * claims) }));
}
