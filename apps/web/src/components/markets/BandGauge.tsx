import type { Market } from '../../lib/api';
import { band, indexValue } from '../../lib/market';
import { fmtLevel, fmtRange } from '../../lib/price';

/** A thin bar: where the price sits between the two prices the payout scales across. The marker clamps to the bar. */
export default function BandGauge({ market }: { market: Market }) {
  const { lower, upper } = band(market);
  const idx = indexValue(market);
  const pct = idx === null ? null : Math.min(1, Math.max(0, (idx - lower) / (upper - lower)));
  const label = idx === null ? `Pays out between ${fmtRange(market)}; no price yet` : `Price ${fmtLevel(market, idx)}, ${Math.round((pct ?? 0) * 100)} percent of the way between ${fmtRange(market)}`;
  return (
    <div className="gauge" role="img" aria-label={label}>
      <div className="gauge-track" aria-hidden="true">
        {pct !== null && <span className="gauge-fill" style={{ width: `${pct * 100}%` }} />}
        {pct !== null && <span className="gauge-mark" style={{ left: `${pct * 100}%` }} />}
      </div>
    </div>
  );
}
