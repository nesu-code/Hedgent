import type { Market } from '../../lib/api';
import { band, indexValue } from '../../lib/market';
import { fmtBand, fmtLevel, priceOf } from '../../lib/price';

/**
 * Where the price sits inside the payout range: Rises pays $0 at the lower end and $1 at the upper end.
 * Ends are labelled in price (index for markets without one). The marker clamps to the track; the text
 * alternative says so when the reading is outside the range.
 */
export default function BandGauge({ market }: { market: Market }) {
  const { lower, upper } = band(market);
  const ends = fmtBand(market);
  const idx = indexValue(market);
  const what = priceOf(market) ? 'Price' : 'Index';
  const pct = idx === null ? null : Math.min(1, Math.max(0, (idx - lower) / (upper - lower)));
  const outside = idx === null ? '' : idx <= lower ? ', at or below the lower end' : idx >= upper ? ', at or above the upper end' : '';
  const label = idx === null
    ? `Payout range ${ends.lower} to ${ends.upper}; no reading yet`
    : `${what} ${fmtLevel(market, idx)} in payout range ${ends.lower} to ${ends.upper}, ${Math.round((pct ?? 0) * 100)} percent of the way up${outside}`;
  return (
    <div className="gauge" role="img" aria-label={label}>
      <div className="gauge-track" aria-hidden="true">
        {pct !== null && <span className="gauge-fill" style={{ width: `${pct * 100}%` }} />}
        {pct !== null && <span className="gauge-mark" style={{ left: `${pct * 100}%` }} />}
      </div>
      <div className="gauge-ends num" aria-hidden="true">
        <span>{ends.lower}<small> Rises $0</small></span>
        <span><small>Rises $1 </small>{ends.upper}</span>
      </div>
    </div>
  );
}
