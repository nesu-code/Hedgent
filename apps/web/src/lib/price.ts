/**
 * Price-first display helpers. The engine pays on an index (100 at open); when
 * the API sends `underlying.price`, every index level maps to a real price by
 * price = baseline * index / 100, and the UI shows that price instead. Markets
 * without `price` (AI cost blend, older APIs) fall back to the index.
 */
import type { ClaimSide, Market, PriceInfo } from './api';
import { formatLeft } from './format';
import { band, breakEvenIndex, indexMove, indexValue, isThreshold, marketTicker } from './market';

/** Polymarket odds are served as percent values with this unit, e.g. "63.5% chance". */
export const ODDS_UNIT = '% chance';

/** USD/IDR is served in rupiah per dollar: shown as "Rp 18,413", never with a dollar sign. */
export const IDR_UNIT = 'IDR per USD';

export const priceOf = (m: Market): PriceInfo | null => m.underlying?.price ?? null;

export function formatPrice(info: PriceInfo, value: number): string {
  const body = value.toLocaleString('en-US', { minimumFractionDigits: info.decimals, maximumFractionDigits: info.decimals });
  if (info.unit === ODDS_UNIT) return `${body}${ODDS_UNIT}`;
  if (info.unit === IDR_UNIT) return `Rp ${body}`;
  return `$${body}${info.unit === '$/GPU-hour' ? '/hr' : ''}`;
}

export const priceFromIndex = (info: PriceInfo, idx: number): number => (info.baseline * idx) / 100;

/** An index level shown as a price when the market has one, else as the index. */
export const fmtLevel = (m: Market, idx: number): string => {
  const info = priceOf(m);
  return info ? formatPrice(info, priceFromIndex(info, idx)) : idx.toFixed(2);
};

/** Latest reading (price, else index) as text; an em dash before the first reading. */
export function fmtCurrent(m: Market): string {
  const idx = indexValue(m);
  return idx === null ? '—' : fmtLevel(m, idx);
}

/** Move since open in percent; identical for price and index because the index is linear in price. */
export function priceMove(m: Market): number | null {
  const info = priceOf(m);
  if (info && info.current !== null) return (info.current / info.baseline - 1) * 100;
  return indexMove(m);
}

/** Band ends as text, e.g. { lower: "$2.06/hr", upper: "$3.43/hr" }. */
export function fmtBand(m: Market): { lower: string; upper: string } {
  const { lower, upper } = band(m);
  return { lower: fmtLevel(m, lower), upper: fmtLevel(m, upper) };
}

export const breakEvenLevel = (m: Market, side: ClaimSide, claimPriceUsd: number): string => fmtLevel(m, breakEvenIndex(m, side, claimPriceUsd));

/** The strike of a threshold market as a price ("$44,000"); its baseline is the strike. Empty string on other markets. */
export function fmtStrike(m: Market): string {
  const info = priceOf(m);
  return isThreshold(m) && info ? formatPrice(info, info.baseline) : '';
}

/** What the bettor is betting on, in plain words. */
function subject(m: Market, side: ClaimSide): string {
  const more = side === 'LONG';
  if (isThreshold(m)) return `${marketTicker(m)} will end ${more ? 'ABOVE' : 'AT OR BELOW'} ${fmtStrike(m)}`;
  const kind = m.underlying?.kind;
  if (kind === 'gpu') return `H100 will cost ${more ? 'MORE' : 'LESS'}`;
  if (kind === 'polymarket') return `the odds on ${m.underlying && 'polymarket' in m.underlying && m.underlying.polymarket ? m.underlying.polymarket.title : 'this Polymarket market'} will ${more ? 'RISE' : 'FALL'}`;
  if (kind === 'usdt-usd') return `USDT will trade ${more ? 'HIGHER' : 'LOWER'}`;
  if (kind === 'usd-idr') return `the rupiah will be ${more ? 'WEAKER' : 'STRONGER'}`;
  if (kind === 'usdc-usd') return `USDC will trade ${more ? 'HIGHER' : 'LOWER'}`;
  if (kind === 'ai-cost-blend' || !kind) return `the AI cost index will end ${more ? 'HIGHER' : 'LOWER'}`;
  return `${marketTicker(m)} will be worth ${more ? 'MORE' : 'LESS'}`;
}

/**
 * Plain-English payout for one side, from the band. Conditional on the final
 * price; nothing here predicts where the price ends.
 */
export function payoutSentence(m: Market, side: ClaimSide): string {
  const { lower, upper } = band(m);
  const [lo, hi, mid] = [fmtLevel(m, lower), fmtLevel(m, upper), fmtLevel(m, (lower + upper) / 2)];
  const [full, none] = side === 'LONG' ? [`${hi} or more`, `${lo} or less`] : [`${lo} or less`, `${hi} or more`];
  const what = m.underlying?.kind === 'polymarket' ? 'odds' : priceOf(m) ? 'price' : 'index';
  return `You are betting ${subject(m, side)}. If the final ${what} is ${full}, each claim pays $1; at ${mid} it pays $0.50; at ${none} it pays $0.`;
}

/** The band rule from the Rises side, e.g. "Rises pays $0 if BTC ends at or below $37,103, $1 at or above $50,198 ...". */
export function bandRule(m: Market): string {
  const { lower, upper } = band(m);
  const t = m.underlying?.kind === 'polymarket' ? 'the odds' : priceOf(m) ? marketTicker(m) : 'the index';
  if (isThreshold(m)) return `Yes pays $0 if ${t} ends at or below ${fmtLevel(m, lower)}, $1 at or above ${fmtLevel(m, upper)}, and scales in between. No pays the rest.`;
  return `Rises pays $0 if ${t} ends at or below ${fmtLevel(m, lower)}, $1 at or above ${fmtLevel(m, upper)}, and scales in between. Falls pays the rest.`;
}

/** The market as a yes/no question: "Will BTC be higher in 5h 46m?". Past tense once it has ended. */
export function marketQuestion(m: Market, now: number): string {
  const left = m.expiry - now;
  const open = m.status === 'open' && left > 0;
  const u = m.underlying;
  if (u?.kind === 'polymarket') {
    const title = 'polymarket' in u && u.polymarket ? u.polymarket.title : 'this Polymarket market';
    return open ? `Will the odds of "${title}" be higher in ${formatLeft(left)}?` : `Did the odds of "${title}" end higher than they started?`;
  }
  if (u?.kind === 'usd-idr' && !isThreshold(m)) {
    const from = fmtLevel(m, 100);
    return open ? `Will the rupiah be weaker in ${formatLeft(left)}? (USD/IDR above ${from})` : `Did the rupiah end weaker than it opened? (USD/IDR above ${from})`;
  }
  if (isThreshold(m)) return open ? `Will ${marketTicker(m)} end above ${fmtStrike(m)}?` : `Did ${marketTicker(m)} end above ${fmtStrike(m)}?`;
  const [thing, verb] = u?.kind === 'gpu' ? ['the H100 rental price', 'be'] : u?.kind === 'ai-cost-blend' || !u ? ['AI costs', 'be'] : [marketTicker(m), 'be'];
  return open ? `Will ${thing} ${verb} higher in ${formatLeft(left)}?` : `Did ${thing} end higher than it opened?`;
}

/** "$37,120 and $50,222": the two prices between which the payout scales. */
export function fmtRange(m: Market): string {
  const { lower, upper } = fmtBand(m);
  // "26.5% and 66.5% chance" rather than repeating the unit twice
  return priceOf(m)?.unit === ODDS_UNIT ? `${lower.replace(ODDS_UNIT, '%')} and ${upper}` : `${lower} and ${upper}`;
}

/**
 * The line under a market's gauge. A threshold market names its strike and the narrow window the payout
 * scales across; every other market says where the payout starts and ends.
 */
export function rangeLine(m: Market): string {
  if (isThreshold(m)) return `Strike ${fmtStrike(m)}. Yes pays $1 at ${fmtBand(m).upper} or more and $0 at ${fmtBand(m).lower} or less`;
  return `Pays out between ${fmtRange(m)}`;
}

/** Label for the chart's reference line: the strike on a threshold market, else the opening price. */
export function referenceLabel(m: Market, info: PriceInfo): string {
  return `${isThreshold(m) ? 'Strike' : 'Open'} ${formatPrice(info, info.baseline)}`;
}
