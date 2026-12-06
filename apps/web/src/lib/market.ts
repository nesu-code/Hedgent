/** Display helpers shared by the trading UI. Pure functions of API data. */
import type { ClaimSide, Market, SpotKind } from './api';
import { longPayoutUsd } from './format';

export const SPREAD = 0.02;

const SPOT_NAMES: Record<SpotKind, { name: string; ticker: string }> = {
  'hbar-usd': { name: 'HBAR / USD', ticker: 'HBAR' },
  'btc-usd': { name: 'BTC / USD', ticker: 'BTC' },
  'eth-usd': { name: 'ETH / USD', ticker: 'ETH' },
  'paxg-usd': { name: 'Gold (PAXG / USD)', ticker: 'GOLD' },
  'usdt-usd': { name: 'USDT / USD', ticker: 'USDT' },
  'usdc-usd': { name: 'USDC / USD', ticker: 'USDC' },
  'sauce-usd': { name: 'SAUCE / USD', ticker: 'SAUCE' },
  'usd-idr': { name: 'USD / IDR (rupiah)', ticker: 'USD/IDR' },
  polymarket: { name: 'Polymarket odds', ticker: 'ODDS' },
};

const spotKind = (m: Market): SpotKind | null => (m.underlying && m.underlying.kind in SPOT_NAMES ? (m.underlying.kind as SpotKind) : null);

export function marketName(m: Market): string {
  const k = spotKind(m);
  if (k === 'polymarket') return m.underlying && 'label' in m.underlying ? m.underlying.label : SPOT_NAMES[k].name;
  if (k) return SPOT_NAMES[k].name;
  return m.underlying?.kind === 'gpu' ? 'H100 GPU-hour' : 'AI cost index';
}

export function marketTicker(m: Market): string {
  const k = spotKind(m);
  if (k) return SPOT_NAMES[k].ticker;
  return m.underlying?.kind === 'gpu' ? 'H100' : 'AICOST';
}

/** A binary-style market ("above $X at expiry?"): the API sends the frozen strike. */
export function isThreshold(m: Market): boolean {
  const u = m.underlying;
  return !!u && 'threshold' in u && !!u.threshold;
}

/** One claim bought at `cost` pays $1 at best: the best-case multiple, floored to one decimal so it is never overstated. */
export const bestMultiple = (cost: number): number => Math.floor((1 / cost) * 10) / 10;

/** Best case of a claim at or above this multiple is called a long shot. */
export const LONG_SHOT_MULTIPLE = 5;
export const isLongShot = (cost: number | null): boolean => cost !== null && cost > 0 && bestMultiple(cost) >= LONG_SHOT_MULTIPLE;

/** "2x", "4.2x", "21x", "1,000x+": one decimal below 10x, whole numbers above, capped so a $0.0001 claim does not print 10000.0x. */
export function fmtMultiple(times: number): string {
  if (times >= 1000) return '1,000x+';
  return `${times >= 10 ? Math.floor(times).toLocaleString('en-US') : times.toFixed(1).replace(/\.0$/, '')}x`;
}

/** Dollars for a payout estimate: cents below $100, whole dollars with separators above. */
export const fmtPayout = (v: number): string => (v >= 100 ? `$${Math.floor(v).toLocaleString('en-US')}` : `$${v.toFixed(2)}`);

export const indexValue = (m: Market) => (m.index ? Number(m.index.indexE6) / 1e6 : null);

/** USD price of the underlying when the index is a single GPU price (index 100 = baseline). */
export function underlyingUsd(m: Market): number | null {
  const idx = indexValue(m);
  if (idx === null || m.underlying?.kind !== 'gpu') return null;
  return (Number(m.underlying.baselineGpuHourlyMicros) / 1e6) * (idx / 100);
}

/** Current value of one claim: settled payout, else fair value at the latest index. */
export function claimPrice(m: Market, side: ClaimSide): number | null {
  if (m.payouts) return Number(side === 'LONG' ? m.payouts.longMicros : m.payouts.shortMicros) / 1e6;
  if (!m.index) return null;
  const long = longPayoutUsd(m.index.indexE6, m.lowerE6, m.upperE6);
  return side === 'LONG' ? long : 1 - long;
}

/** v3 markets charge the taker a protocol fee on top of the quote, as a fraction of the price. */
export const feeRate = (m: Market): number => (m.feeBps ?? 0) / 10_000;

/** Plain note for wherever a cost is shown, or null when the market charges no fee. */
export function feeNote(m: Market): string | undefined {
  const pct = (m.feeBps ?? 0) / 100;
  return pct > 0 ? `includes a ${pct}% protocol fee` : undefined;
}

/** What one claim costs to buy now: fair value plus the maker's spread (capped at $1) plus the v3 protocol fee. Null before the first reading. */
export function askPrice(m: Market, side: ClaimSide): number | null {
  const fair = claimPrice(m, side);
  return fair === null ? null : Math.min(1, fair * (1 + SPREAD)) * (1 + feeRate(m));
}

export const band = (m: Market) => ({ lower: Number(m.lowerE6) / 1e6, upper: Number(m.upperE6) / 1e6 });

/** Index level at which a claim bought at `price` exactly breaks even at settlement. */
export function breakEvenIndex(m: Market, side: ClaimSide, price: number): number {
  const { lower, upper } = band(m);
  return side === 'LONG' ? lower + price * (upper - lower) : upper - price * (upper - lower);
}

export const usd = (v: number, digits = 2) => `$${v.toFixed(digits)}`;

export type MarketSort = 'ending' | 'latest';

/**
 * Open markets: 'ending' puts the soonest expiry first, 'latest' the furthest expiry first.
 * Ended markets are history, so they always list the most recently ended first.
 */
export function sortMarkets(markets: Market[], sort: MarketSort): Market[] {
  return [...markets].sort((a, b) => {
    const open = a.status === 'open' && b.status === 'open';
    return open && sort === 'ending' ? a.expiry - b.expiry : b.expiry - a.expiry;
  });
}

/** Move of the index from the 100 baseline, in percent. */
export function indexMove(m: Market): number | null {
  const idx = indexValue(m);
  return idx === null ? null : idx - 100;
}
