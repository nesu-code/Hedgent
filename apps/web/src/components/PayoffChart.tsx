import { useEffect, useRef } from 'react';
import {
  createChart,
  createSeriesMarkers,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Time,
} from 'lightweight-charts';
import { MAX_COST_DELTA_PCT, MIN_COST_DELTA_PCT, computePositionPayoff } from '../lib/payoff';

const toTime = (delta: number) => (delta - MIN_COST_DELTA_PCT) as Time;

function payoutData(side: 'long' | 'short') {
  const points = [];
  for (let d = MIN_COST_DELTA_PCT; d <= MAX_COST_DELTA_PCT; d += 1) {
    const p = computePositionPayoff(d);
    points.push({ time: toTime(d), value: (side === 'long' ? p.longMicros : p.shortMicros) / 1_000_000 });
  }
  return points;
}

export default function PayoffChart({ delta, side }: { delta: number; side: 'long' | 'short' }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<{
    chart: IChartApi;
    long: ISeriesApi<'Line'>;
    short: ISeriesApi<'Line'>;
    markers: ISeriesMarkersPluginApi<Time>;
  } | undefined>(undefined);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const chart = createChart(host, {
      autoSize: true,
      layout: {
        background: { color: 'transparent' },
        textColor: '#a4a4a4',
        fontFamily: "'Geist Mono', ui-monospace, Menlo, monospace",
        fontSize: 10,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: 'rgba(255,255,255,0.06)' },
        horzLines: { color: 'rgba(255,255,255,0.06)' },
      },
      rightPriceScale: {
        borderColor: 'rgba(255,255,255,0.15)',
      },
      timeScale: {
        borderColor: 'rgba(255,255,255,0.15)',
        fixLeftEdge: true,
        fixRightEdge: true,
        tickMarkFormatter: (t: number) => `${t + MIN_COST_DELTA_PCT}%`,
      },
      crosshair: {
        vertLine: { color: 'rgba(255,255,255,0.25)', labelBackgroundColor: '#d2582b' },
        horzLine: { color: 'rgba(255,255,255,0.25)', labelBackgroundColor: '#d2582b' },
      },
      localization: {
        priceFormatter: (v: number) => `$${v.toFixed(2)}`,
      },
    });

    const long = chart.addSeries(LineSeries, {
      color: '#e0653a',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerRadius: 3,
      title: 'Rises (LONG)',
    });
    long.setData(payoutData('long'));

    const short = chart.addSeries(LineSeries, {
      color: 'rgba(237,237,237,0.5)',
      lineWidth: 2,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerRadius: 3,
      title: 'Falls (SHORT)',
    });
    short.setData(payoutData('short'));

    const markers = createSeriesMarkers(long, []);
    chart.timeScale().fitContent();
    chartRef.current = { chart, long, short, markers };

    return () => {
      chart.remove();
      chartRef.current = undefined;
    };
  }, []);

  useEffect(() => {
    const refs = chartRef.current;
    if (!refs) return;
    refs.markers.setMarkers([
      {
        time: toTime(delta),
        position: 'inBar',
        shape: 'circle',
        color: side === 'long' ? '#e0653a' : '#ededed',
        size: 1.4,
      },
    ]);
  }, [delta, side]);

  return (
    <div className="term-chart">
      <div className="term-chart-legend" aria-hidden="true">
        <span className="term-chart-key term-chart-key--long">Rises (LONG) payout</span>
        <span className="term-chart-key term-chart-key--short">Falls (SHORT) payout</span>
      </div>
      <div
        ref={hostRef}
        className="term-chart-host"
        role="img"
        aria-label="Payoff curve: Rises (LONG) payout rises with compute cost, Falls (SHORT) payout rises as costs fall"
      />
    </div>
  );
}
