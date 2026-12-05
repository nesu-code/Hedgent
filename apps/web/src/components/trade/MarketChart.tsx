import { useEffect, useRef } from 'react';
import { createChart, LineSeries, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts';
import type { IndexPoint, Market, Trade } from '../../lib/api';
import { formatMicros, longPayoutUsd } from '../../lib/format';

const COLORS = { long: '#e0653a', short: 'rgba(237,237,237,0.6)' };

type Point = { time: UTCTimestamp; value: number };

/** One value per second, ascending — lightweight-charts rejects duplicate times. */
function series(points: Point[]): Point[] {
  const byTime = new Map<number, Point>();
  for (const p of points) byTime.set(p.time, p);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/**
 * Claim prices over time. Lines: fair value of LONG and SHORT at each anchored
 * index (the payout if the market settled then). Dots: actual fills on chain.
 * The last fair value is extended to `now` (or settlement) so a sparse index
 * still reads as a line.
 */
export default function MarketChart({ market, history, trades, now }: {
  market: Market;
  history: IndexPoint[];
  trades: Trade[];
  now: number;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const refs = useRef<{ chart: IChartApi; lines: ISeriesApi<'Line'>[] } | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const chart = createChart(host, {
      autoSize: true,
      layout: { background: { color: 'transparent' }, textColor: '#a4a4a4', fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 10, attributionLogo: false },
      grid: { vertLines: { color: 'rgba(255,255,255,0.05)' }, horzLines: { color: 'rgba(255,255,255,0.05)' } },
      rightPriceScale: { borderColor: 'rgba(255,255,255,0.15)', scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { borderColor: 'rgba(255,255,255,0.15)', timeVisible: true, secondsVisible: false },
      localization: { priceFormatter: (v: number) => `$${v.toFixed(3)}` },
    });
    const line = (color: string, title: string, dots = false) => chart.addSeries(LineSeries, {
      color, lineWidth: 2, title, priceLineVisible: false, lastValueVisible: !dots,
      ...(dots ? { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 4 } : {}),
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 1 } }),
    });
    refs.current = {
      chart,
      lines: [
        line(COLORS.long, 'LONG fair'),
        line(COLORS.short, 'SHORT fair'),
        line(COLORS.long, 'LONG fills', true),
        line(COLORS.short, 'SHORT fills', true),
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
    r.lines[0].setData(series(fair.map((p) => ({ time: p.time, value: p.long }))));
    r.lines[1].setData(series(fair.map((p) => ({ time: p.time, value: 1 - p.long }))));
    r.lines[2].setData(fills('LONG'));
    r.lines[3].setData(fills('SHORT'));
    r.chart.timeScale().fitContent();
  }, [history, trades, market.lowerE6, market.upperE6, end]);

  const latest = history[history.length - 1];
  return (
    <div className="trade-chart">
      <div className="term-chart-legend">
        <span className="term-chart-key term-chart-key--long">LONG</span>
        <span className="term-chart-key term-chart-key--short">SHORT</span>
        <span className="term-dim">lines = fair value · dots = fills on chain</span>
        {latest && <span className="term-dim">index {formatMicros(latest.indexE6)} · {history.length} anchored readings · {trades.length} fills</span>}
      </div>
      <div ref={hostRef} className="trade-chart-host" role="img" aria-label={`LONG and SHORT claim prices over time, ${trades.length} fills`} />
    </div>
  );
}
