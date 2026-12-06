import { useEffect, useRef } from 'react';
import { createChart, LineSeries, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts';
import { Hint } from '../ui/Hint';
import type { IndexPoint, Market, Trade } from '../../lib/api';
import { formatMicros, longPayoutUsd } from '../../lib/format';
import { fmtLevel, priceOf } from '../../lib/price';
import PriceChart from './PriceChart';

const COLORS = { long: '#86c79a', short: '#d9808a' };

type Point = { time: UTCTimestamp; value: number };

/** One value per second, ascending — lightweight-charts rejects duplicate times. */
function series(points: Point[]): Point[] {
  const byTime = new Map<number, Point>();
  for (const p of points) byTime.set(p.time, p);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/**
 * Claim prices over time. Lines: fair value of the Rises (LONG) and Falls (SHORT) sides at each anchored
 * index (the payout if the market settled then). Dots: actual fills on chain.
 * The last fair value is extended to `now` (or settlement) so a sparse index
 * still reads as a line.
 */
export default function MarketChart(props: {
  market: Market;
  history: IndexPoint[];
  trades: Trade[];
  now: number;
  loading?: boolean;
}) {
  const info = priceOf(props.market);
  // Real price first; claim prices ($0 to $1) only for markets that have no real price (AI cost blend).
  return info ? <PriceChart {...props} info={info} /> : <ClaimChart {...props} />;
}

function ClaimChart({ market, history, trades, now, loading = false }: {
  market: Market;
  history: IndexPoint[];
  trades: Trade[];
  now: number;
  loading?: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const refs = useRef<{ chart: IChartApi; lines: ISeriesApi<'Line'>[] } | null>(null);
  // Y range follows the data (at least 10 cents wide) so a slow-moving market still shows its movement.
  const range = useRef({ min: 0, max: 1 });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const chart = createChart(host, {
      autoSize: true,
      layout: { background: { color: 'transparent' }, textColor: '#a6a6a6', fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: 'rgba(255,255,255,0.08)' }, horzLines: { color: 'rgba(255,255,255,0.08)' } },
      rightPriceScale: { borderColor: 'rgba(255,255,255,0.2)', scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { borderColor: 'rgba(255,255,255,0.2)', timeVisible: true, secondsVisible: false },
      localization: { priceFormatter: (v: number) => `$${v.toFixed(3)}` },
    });
    const line = (color: string, title: string, dots = false) => chart.addSeries(LineSeries, {
      color, lineWidth: 2, title, priceLineVisible: false, lastValueVisible: !dots,
      ...(dots ? { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 4 } : {}),
      autoscaleInfoProvider: () => ({ priceRange: { minValue: range.current.min, maxValue: range.current.max } }),
    });
    refs.current = {
      chart,
      lines: [
        line(COLORS.long, 'Rises fair'),
        line(COLORS.short, 'Falls fair'),
        line(COLORS.long, 'Rises fills', true),
        line(COLORS.short, 'Falls fills', true),
      ],
    };
    return () => {
      chart.remove();
      refs.current = null;
    };
  }, []);

  // Coarse clock so the chart redraws on data refresh, not every second.
  const tick = Math.floor(now / 15) * 15;
  const end = market.status === 'open' ? tick : Math.min(tick, market.expiry);
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    const fair = history.map((p) => ({ time: p.observedAt as UTCTimestamp, long: longPayoutUsd(p.indexE6, market.lowerE6, market.upperE6) }));
    const last = fair[fair.length - 1];
    if (last && end > last.time) fair.push({ time: end as UTCTimestamp, long: last.long });
    const fills = (side: Trade['side']) =>
      series(trades.filter((t) => t.side === side).map((t) => ({ time: t.timestamp as UTCTimestamp, value: Number(t.unitPriceMicros) / 1e6 })));
    const all = [...fair.flatMap((p) => [p.long, 1 - p.long]), ...trades.map((t) => Number(t.unitPriceMicros) / 1e6)];
    if (all.length) {
      const lo = Math.min(...all), hi = Math.max(...all);
      const half = Math.max(hi - lo, 0.1) / 2 + 0.02, mid = (hi + lo) / 2;
      range.current = { min: Math.max(0, mid - half), max: Math.min(1, mid + half) };
    }
    r.lines[0].setData(series(fair.map((p) => ({ time: p.time, value: p.long }))));
    r.lines[1].setData(series(fair.map((p) => ({ time: p.time, value: 1 - p.long }))));
    r.lines[2].setData(fills('LONG'));
    r.lines[3].setData(fills('SHORT'));
    r.chart.timeScale().fitContent();
  }, [history, trades, market.lowerE6, market.upperE6, end]);

  const latest = history[history.length - 1];
  return (
    <section className="t-frame" aria-label="Price chart">
      <div className="fh">
        <h2><Hint term="fairValue">Fair value</Hint> &amp; fills</h2>
        <div className="chart-legend num">
          <span className="up"><i /><Hint term="long">Price rises</Hint></span>
          <span className="down"><i /><Hint term="short">Price falls</Hint></span>
          <span className="dim">lines fair value · dots fills</span>
        </div>
      </div>
      <div className="chart-box">
        {loading && !history.length && <span className="skel block" aria-label="Loading chart" />}
        <div ref={hostRef} className="chart-host" role="img" aria-label={`Price rises and price falls claim prices over time, ${trades.length} fills`} />
        {!loading && !history.length && <p className="chart-empty">No anchored {priceOf(market) ? 'price' : 'index'} readings yet for this market.</p>}
      </div>
      <div className="chart-foot num muted">
        {latest ? `${priceOf(market) ? 'Price' : 'Index'} ${priceOf(market) ? fmtLevel(market, Number(latest.indexE6) / 1e6) : formatMicros(latest.indexE6)} · ${history.length} anchored readings · ${trades.length} fills` : 'Waiting for the first anchored reading'}
      </div>
    </section>
  );
}
