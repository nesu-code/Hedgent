import type { Market } from '../../lib/api';
import { band, indexValue } from '../../lib/market';

/**
 * Where the index sits inside the payout range: LONG pays $0 at the lower end and $1 at the upper end.
 * The marker clamps to the track; the text alternative says so when the index is outside the range.
 */
export default function BandGauge({ market }: { market: Market }) {
  const { lower, upper } = band(market);
  const idx = indexValue(market);
  const pct = idx === null ? null : Math.min(1, Math.max(0, (idx - lower) / (upper - lower)));
  const outside = idx === null ? '' : idx <= lower ? ', at or below the lower end' : idx >= upper ? ', at or above the upper end' : '';
  const label = idx === null
    ? `Payout range ${lower} to ${upper}; no index reading yet`
    : `Index ${idx.toFixed(2)} in payout range ${lower} to ${upper}, ${Math.round((pct ?? 0) * 100)} percent of the way up${outside}`;
  return (
    <div className="gauge" role="img" aria-label={label}>
      <div className="gauge-track" aria-hidden="true">
        {pct !== null && <span className="gauge-fill" style={{ width: `${pct * 100}%` }} />}
        {pct !== null && <span className="gauge-mark" style={{ left: `${pct * 100}%` }} />}
      </div>
      <div className="gauge-ends num" aria-hidden="true">
        <span>{lower}<small> LONG $0</small></span>
        <span><small>LONG $1 </small>{upper}</span>
      </div>
    </div>
  );
}
