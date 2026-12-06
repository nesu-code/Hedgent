import { useEffect, useRef } from 'react';
import {
  createChart, createSeriesMarkers, LineSeries, LineStyle,
  type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi, type Time, type UTCTimestamp,
} from 'lightweight-charts';
import type { IndexPoint, Market, PriceInfo, Trade } from '../../lib/api';
import { formatPrice, fmtCurrent, priceFromIndex } from '../../lib/price';

const COLORS = { price: '#f2f2f2', long: '#86c79a', short: '#d9808a', band: 'rgba(255,255,255,0.35)' };

/** One value per second, ascending: lightweight-charts rejects duplicate times. */
function dedupe(points: { time: UTCTimestamp; value: number }[]) {
  const byTime = new Map<number, { time: UTCTimestamp; value: number }>();
  for (const p of points) byTime.set(p.time, p);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/**
 * The real price the market follows (BTC in dollars, GPU per hour), read from the anchored index
 * readings. The payout range edges are drawn as dashed lines when they fall inside the visible
 * range; fills are arrows on the line (green = Rises, red = Falls).
 */
export default function PriceChart({ market, info, history, trades, now, loading = false }: {
  market: Market;
  info: PriceInfo;
  history: IndexPoint[];
  trades: Trade[];
  now: number;
  loading?: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const refs = useRef<{ chart: IChartApi; line: ISeriesApi<'Line'>; markers: ISeriesMarkersPluginApi<Time>; guides: IPriceLine[] } | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const chart = createChart(host, {
      autoSize: true,
      layout: { background: { color: 'transparent' }, textColor: '#a6a6a6', fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: 'rgba(255,255,255,0.08)' }, horzLines: { color: 'rgba(255,255,255,0.08)' } },
      rightPriceScale: { borderColor: 'rgba(255,255,255,0.2)', scaleMargins: { top: 0.15, bottom: 0.15 } },
      timeScale: { borderColor: 'rgba(255,255,255,0.2)', timeVisible: true, secondsVisible: false },
      localization: { priceFormatter: (v: number) => formatPrice(info, v) },
    });
    const line = chart.addSeries(LineSeries, {
      color: COLORS.price, lineWidth: 2, priceLineVisible: true, lastValueVisible: true,
      // A slow market would draw a flat line: never zoom tighter than 0.4% of the price.
      autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number }; margins?: unknown } | null) => {
        const r = original();
        if (!r) return r;
        const { minValue, maxValue } = r.priceRange;
        const mid = (minValue + maxValue) / 2;
        const minSpan = mid * 0.004;
        return maxValue - minValue >= minSpan ? r : { ...r, priceRange: { minValue: mid - minSpan / 2, maxValue: mid + minSpan / 2 } };
      },
    });
    refs.current = { chart, line, markers: createSeriesMarkers(line, []), guides: [] };
    return () => {
      chart.remove();
      refs.current = null;
    };
  }, [info.decimals, info.unit]);

  const tick = Math.floor(now / 15) * 15;
  const end = market.status === 'open' ? tick : Math.min(tick, market.expiry);
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    const pts = history.map((p) => ({ time: p.observedAt as UTCTimestamp, value: priceFromIndex(info, Number(p.indexE6) / 1e6) }));
    const last = pts[pts.length - 1];
    if (last && end > last.time) pts.push({ time: end as UTCTimestamp, value: last.value });
    const data = dedupe(pts);
    r.line.setData(data);

    for (const g of r.guides) r.line.removePriceLine(g);
    r.guides = [
      { price: info.lower, title: 'Rises pays $0' },
      { price: info.upper, title: 'Rises pays $1' },
    ].map((g) => r.line.createPriceLine({ price: g.price, color: COLORS.band, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: g.title }));

    const priceAt = (t: number) => {
      let v = data[0]?.value;
      for (const p of data) { if (p.time <= t) v = p.value; else break; }
      return v;
    };
    r.markers.setMarkers(
      trades
        .filter((t) => data.length && priceAt(t.timestamp) !== undefined)
        .sort((a, b) => a.timestamp - b.timestamp)
        .map((t) => ({
          time: Math.max(t.timestamp, data[0].time) as UTCTimestamp,
          position: t.side === 'LONG' ? 'belowBar' as const : 'aboveBar' as const,
          shape: t.side === 'LONG' ? 'arrowUp' as const : 'arrowDown' as const,
          color: t.side === 'LONG' ? COLORS.long : COLORS.short,
          text: t.side === 'LONG' ? 'Rises' : 'Falls',
        }))
    );
    r.chart.timeScale().fitContent();
  }, [history, trades, info, end]);

  return (
    <section className="t-frame" aria-label="Price chart">
      <div className="fh">
        <h2>{info.label}</h2>
        <div className="chart-legend num">
          <span className="dim">payout range {formatPrice(info, info.lower)} to {formatPrice(info, info.upper)} · arrows: your fills</span>
        </div>
      </div>
      <div className="chart-box">
        {loading && !history.length && <span className="skel block" aria-label="Loading chart" />}
        <div ref={hostRef} className="chart-host" role="img" aria-label={`${info.label} over time, ${trades.length} fills`} />
        {!loading && !history.length && <p className="chart-empty">No anchored price readings yet for this market.</p>}
      </div>
      <div className="chart-foot num muted">
        {history.length ? `${fmtCurrent(market)} now · ${history.length} anchored readings · ${trades.length} fills` : 'Waiting for the first anchored reading'}
      </div>
    </section>
  );
}
