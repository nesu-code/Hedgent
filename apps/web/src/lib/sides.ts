/** Display names for the two claim sides. API values and code identifiers stay LONG/SHORT. */
import type { ClaimSide, Market } from './api';
import { isThreshold, marketTicker } from './market';
import { fmtStrike } from './price';

export const SIDE_NAME: Record<ClaimSide, string> = { LONG: 'Price rises', SHORT: 'Price falls' };
export const SIDE_CHIP: Record<ClaimSide, string> = { LONG: 'Rises', SHORT: 'Falls' };
/** Console / proof views keep the technical name next to the plain one. */
export const SIDE_TECH: Record<ClaimSide, string> = { LONG: 'Rises (LONG)', SHORT: 'Falls (SHORT)' };

/** Technical label for any decision side, passing HOLD and unknown values through. */
export const sideTech = (side: string | undefined | null): string =>
  side === 'LONG' || side === 'SHORT' ? SIDE_TECH[side] : side ?? '—';

/** Short side name for this market: Yes/No on a threshold market, else Rises/Falls. */
export const chipFor = (m: Market, side: ClaimSide): string => (isThreshold(m) ? (side === 'LONG' ? 'Yes' : 'No') : SIDE_CHIP[side]);

/** Card button headline: Yes/No on a threshold market, else the arrows. */
export const buttonFor = (m: Market, side: ClaimSide): string => (isThreshold(m) ? chipFor(m, side) : side === 'LONG' ? '▲ Up' : '▼ Down');

/** Plain subtitle under Up/Down where the arrows alone need translating: for USD/IDR, up is a weaker rupiah. */
export function sideSubtitle(m: Market, side: ClaimSide): string | null {
  if (m.underlying?.kind !== 'usd-idr') return null;
  return side === 'LONG' ? 'Rupiah weaker' : 'Rupiah stronger';
}

/** What the Protect panel calls the thing being tracked: "BTC", "the odds", "costs". */
export function sideSubject(m: Market): string {
  const kind = m.underlying?.kind;
  if (kind === 'polymarket') return 'the odds';
  if (kind === 'ai-cost-blend' || !kind) return 'costs';
  return marketTicker(m);
}

/** Plain-language side buttons for the Protect panel, worded for the market kind. */
export function sideLabels(m: Market): Record<ClaimSide, string> {
  const kind = m.underlying?.kind;
  if (kind === 'polymarket') return { LONG: 'Odds rise', SHORT: 'Odds fall' };
  if (kind === 'ai-cost-blend' || !kind) return { LONG: 'Costs rise', SHORT: 'Costs fall' };
  if (kind === 'usd-idr') return { LONG: 'Up', SHORT: 'Down' };
  const t = marketTicker(m);
  if (isThreshold(m)) return { LONG: `Yes, ${t} ends above ${fmtStrike(m)}`, SHORT: `No, ${t} ends at or below ${fmtStrike(m)}` };
  return { LONG: `${t} goes up`, SHORT: `${t} goes down` };
}
