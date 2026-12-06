import type { ClaimSide, Market } from '../../lib/api';
import { sideLabels, sideSubtitle, SIDE_NAME } from '../../lib/sides';
import { sideExample } from './tryData';

/** Step 2: Up or Down, in the market's own words with one example each. */
export default function SideStep({ market, side, onPick }: { market: Market; side: ClaimSide | null; onPick: (s: ClaimSide) => void }) {
  const labels = sideLabels(market);
  return (
    <div className="ty-grid two" role="group" aria-label="Choose what you fear">
      {(['LONG', 'SHORT'] as const).map((s) => (
        <button key={s} type="button" className={`ty-pick ${s === 'LONG' ? 'up' : 'down'}`} aria-pressed={side === s} onClick={() => onPick(s)}>
          <span className="ty-arrow" aria-hidden="true">{s === 'LONG' ? '▲' : '▼'}</span>
          <b>{labels[s]}</b>
          <span className="ty-pick-meta"><span>{sideSubtitle(market, s) ?? SIDE_NAME[s]}</span></span>
          <span className="ty-eg">{sideExample(market, s)}</span>
        </button>
      ))}
    </div>
  );
}
