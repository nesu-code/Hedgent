import { useState } from 'react';
import type { IndexHistory, Market, PriceInfo } from '../../lib/api';
import { useResource } from '../../hooks/useResource';
import { longPayoutUsd } from '../../lib/format';
import { marketName, marketTicker } from '../../lib/market';
import { formatPrice, priceFromIndex, priceOf } from '../../lib/price';
import { SIDE_NAME } from '../../lib/sides';

const PRESETS = [-10, 0, 10] as const;
const SPAN = 30;
const W = 240;
const H = 56;

function Spark({ market, info }: { market: Market; info: PriceInfo }) {
  const { data } = useResource<IndexHistory>(`/v1/index/history/${encodeURIComponent(market.seriesId)}`, 0);
  const points = data?.points;
  if (!points || points.length < 2) return <div className="lp-skel lp-spark" aria-hidden="true" />;
  const values = points.map((p) => priceFromIndex(info, Number(p.indexE6) / 1e6));
  // Never zoom tighter than 1.5% of the price, so tiny feed noise does not look like a crash.
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  const span = Math.max(hi - lo, ((hi + lo) / 2) * 0.015) || 1;
  const min = (hi + lo) / 2 - span / 2;
  const d = values
    .map((v, i) => `${i ? 'L' : 'M'}${((i / (values.length - 1)) * W).toFixed(1)} ${(H - 3 - ((v - min) / span) * (H - 6)).toFixed(1)}`)
    .join(' ');
  return (
    <svg className="lp-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
      aria-label={`Price history, ${values.length} readings, from ${formatPrice(info, values[0])} to ${formatPrice(info, values[values.length - 1])}`}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** One open market: the real price, its history, and what each side pays if the price ends elsewhere. */
function Market_({ market }: { market: Market }) {
  const info = priceOf(market) as PriceInfo;
  const [shift, setShift] = useState(-10);
  const current = info.current as number;
  const finalPrice = current * (1 + shift / 100);
  const indexE6 = String(Math.round((finalPrice / info.baseline) * 100 * 1e6));
  const rises = longPayoutUsd(indexE6, market.lowerE6, market.upperE6);
  const sign = shift > 0 ? '+' : '';

  return (
    <>
      <p className="lp-card-label">{marketName(market)}</p>
      <p className="lp-card-price num">{formatPrice(info, current)}</p>
      <Spark market={market} info={info} />

      <div className="lp-what" role="group" aria-label="What if the price moves">
        <p className="lp-card-label">If the price ends</p>
        <div className="lp-presets">
          {PRESETS.map((p) => (
            <button key={p} type="button" className="lp-chip" aria-pressed={shift === p} onClick={() => setShift(p)}>
              {p === 0 ? 'Flat' : `${p > 0 ? '+' : ''}${p}%`}
            </button>
          ))}
        </div>
        <input type="range" min={-SPAN} max={SPAN} step={1} value={shift} onChange={(e) => setShift(Number(e.target.value))}
          aria-label="Final price change in percent" aria-valuetext={`${sign}${shift} percent, ${formatPrice(info, finalPrice)}`} />
        <p className="lp-card-out num" aria-live="polite">
          at {formatPrice(info, finalPrice)} ({sign}{shift}%), {SIDE_NAME.LONG} pays{' '}
          <strong>${rises.toFixed(2)}</strong> per $1 claim
        </p>
      </div>
    </>
  );
}

export default function LiveCard({ markets, loading }: { markets: Market[]; loading: boolean }) {
  const [pick, setPick] = useState(0);
  const market = markets[Math.min(pick, markets.length - 1)];

  if (!market) {
    return (
      <aside className="lp-card" aria-label="Live market" aria-busy={loading}>
        <p className="lp-card-label"><span className="lp-dot" aria-hidden="true" /> Live</p>
        <div className="lp-skel lp-skel--price" aria-hidden="true" />
        <div className="lp-skel lp-spark" aria-hidden="true" />
        <p className="lp-card-note">{loading ? 'Loading live prices' : 'Live prices appear when the market feed is online.'}</p>
      </aside>
    );
  }

  return (
    <aside className="lp-card" aria-label="Live market">
      <div className="lp-card-top">
        <p className="lp-card-label"><span className="lp-dot" aria-hidden="true" /> Live</p>
        {markets.length > 1 && (
          <div className="lp-tabs" role="group" aria-label="Choose a market">
            {markets.map((m, i) => (
              <button key={m.address} type="button" className="lp-chip" aria-pressed={i === pick} onClick={() => setPick(i)}>
                {marketTicker(m)}
              </button>
            ))}
          </div>
        )}
      </div>
      <Market_ key={market.address} market={market} />
    </aside>
  );
}
