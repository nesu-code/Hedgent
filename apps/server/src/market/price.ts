/**
 * Price view of the index, for display. The engine pays on the index
 * (100 at open); when the index is linear in ONE price, every index value maps
 * back to that price: price = baseline * index / 100.
 */
import type { UnderlyingKind } from '../benchmark/underlyings.js';

export interface PriceInfo {
  unit: string;
  label: string;
  /** Price at open, display units (USD, rupiah per dollar for usd-idr, or percent for Polymarket odds). */
  baseline: number;
  /** Price implied by the latest anchored index, null before the first one. */
  current: number | null;
  lower: number;
  upper: number;
  decimals: number;
}

/** USD/IDR is the price of one dollar in rupiah: a bare number with its own unit, never a dollar amount. */
export const IDR_UNIT = 'IDR per USD';

export const GPU_PRICE_LABEL = { unit: '$/GPU-hour', label: 'H100 rental price' } as const;

const SPOT_UNIT = 'USD';
/** Polymarket odds are shown as a percent: 0.635 is "63.5% chance". */
export const ODDS_UNIT = '% chance';

/** Sensible display decimals: 0 for thousands, 2 for dollars, 4 below $1 and for the USDT peg. */
export function priceDecimals(kind: string, baseline: number): number {
  if (kind === 'usdt-usd' || kind === 'usdc-usd') return 4;
  if (kind === 'polymarket') return 1;
  if (kind === 'gpu') return 2;
  if (kind === 'usd-idr') return 0;
  if (baseline >= 1000) return 0;
  return baseline >= 1 ? 2 : 4;
}

const round = (v: number, d: number): number => {
  const f = 10 ** d;
  return Math.round(v * f) / f;
};

/**
 * `baselineMicros` is micro-USD at open; the E6 values use the index scale
 * (100 = 100_000_000). Returns null when the baseline is unusable. Values keep
 * two guard digits beyond `decimals` so the UI rounds once, consistently.
 */
export function priceInfo(
  kind: UnderlyingKind | 'gpu' | 'polymarket',
  label: string,
  baselineMicros: string,
  indexE6: string | null,
  lowerE6: string,
  upperE6: string,
): PriceInfo | null {
  const base = Number(baselineMicros) / 1e6;
  if (!Number.isFinite(base) || base <= 0) return null;
  const decimals = priceDecimals(kind, base);
  // Odds: the baseline is a probability (0..1), displayed as a percent (0..100).
  const scale = kind === 'polymarket' ? 100 : 1;
  const at = (e6: string) => round((base * scale * Number(e6)) / 1e8, decimals + 2);
  return {
    unit: kind === 'gpu' ? GPU_PRICE_LABEL.unit : kind === 'polymarket' ? ODDS_UNIT : kind === 'usd-idr' ? IDR_UNIT : SPOT_UNIT,
    label,
    baseline: round(base * scale, decimals + 2),
    current: indexE6 === null ? null : at(indexE6),
    lower: at(lowerE6),
    upper: at(upperE6),
    decimals,
  };
}
