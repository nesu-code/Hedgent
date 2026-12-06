/** What the /try walkthrough shows: which markets, in what words, and the recorded evidence links. Pure data and helpers. */
import type { ClaimSide, Market } from '../../lib/api';
import { indexValue, isThreshold, marketTicker } from '../../lib/market';

export interface Scenario {
  id: string;
  icon: IconName;
  sentence: string;
  matches: (m: Market) => boolean;
}

export type IconName = 'rupiah' | 'btc' | 'gpu' | 'usdc' | 'odds' | 'hbar' | 'check' | 'wallet' | 'drop' | 'network' | 'play' | 'edit' | 'bolt' | 'lock';

const kindIs = (kind: string) => (m: Market) => m.underlying?.kind === kind && !isThreshold(m);

export const SCENARIOS: Scenario[] = [
  { id: 'idr', icon: 'rupiah', sentence: 'My AI bill is in USD but my currency is falling', matches: kindIs('usd-idr') },
  { id: 'btc', icon: 'btc', sentence: 'I hold BTC', matches: kindIs('btc-usd') },
  { id: 'gpu', icon: 'gpu', sentence: 'I rent GPUs', matches: kindIs('gpu') },
  { id: 'usdc', icon: 'usdc', sentence: 'I hold USDC', matches: kindIs('usdc-usd') },
  { id: 'odds', icon: 'odds', sentence: 'I bet on Polymarket', matches: kindIs('polymarket') },
  { id: 'hbar', icon: 'hbar', sentence: 'I hold HBAR', matches: kindIs('hbar-usd') },
];

export interface Choice { scenario: Scenario; market: Market }

/**
 * One market per scenario. Live mode: only open markets with a reading, the one that ends last (most time to play with).
 * Recorded mode: the latest market of that kind, whatever its status, since the snapshot may hold only settled ones.
 */
export function pickChoices(markets: Market[], demo: boolean): Choice[] {
  const out: Choice[] = [];
  for (const scenario of SCENARIOS) {
    const pool = markets.filter((m) => scenario.matches(m) && indexValue(m) !== null && (demo || m.status === 'open'));
    const market = [...pool].sort((a, b) => b.expiry - a.expiry)[0];
    if (market) out.push({ scenario, market });
  }
  return out;
}

/** One concrete sentence per side, worded for the market kind. */
export function sideExample(m: Market, side: ClaimSide): string {
  const up = side === 'LONG';
  switch (m.underlying?.kind) {
    case 'usd-idr': return up ? 'Rupiah weakens, so your USD bill costs more rupiah.' : 'Rupiah strengthens, so your USD bill costs fewer rupiah.';
    case 'gpu': return up ? 'GPU rent goes up and your cloud bill grows.' : 'GPU rent drops and your bill shrinks.';
    case 'polymarket': return up ? 'The odds climb toward "yes".' : 'The odds slide toward "no".';
    case 'usdc-usd': return up ? 'USDC trades above its $1 peg.' : 'USDC slips below its $1 peg (a depeg).';
    default: return up ? `You hold ${marketTicker(m)} and fear missing a rally, or owe it.` : `You hold ${marketTicker(m)} and fear a drop.`;
  }
}

export const RECORDED_FILL = '0x7b1f0f65c49cf4bee6d98327bdd00f0de9359043dcd503b75abbabc0dbd26691';
export const RECORDED_APPROVAL = '0xe994ada2f91d83be4043a51f39634999277e9663dcb0129d9af62d0609a0dfa7';
export const HCS_TOPIC = '0.0.11748945';
export const HCS_TOPIC_URL = 'https://hashscan.io/testnet/topic/0.0.11748945';

export const PRESETS = [10, 50, 100] as const;
