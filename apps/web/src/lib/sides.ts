/** Display names for the two claim sides. API values and code identifiers stay LONG/SHORT. */
import type { ClaimSide } from './api';

export const SIDE_NAME: Record<ClaimSide, string> = { LONG: 'Price rises', SHORT: 'Price falls' };
export const SIDE_CHIP: Record<ClaimSide, string> = { LONG: 'Rises', SHORT: 'Falls' };
/** Console / proof views keep the technical name next to the plain one. */
export const SIDE_TECH: Record<ClaimSide, string> = { LONG: 'Rises (LONG)', SHORT: 'Falls (SHORT)' };

/** Technical label for any decision side, passing HOLD and unknown values through. */
export const sideTech = (side: string | undefined | null): string =>
  side === 'LONG' || side === 'SHORT' ? SIDE_TECH[side] : side ?? '—';
