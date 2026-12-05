import { useEffect, useRef } from 'react';
import {
  AreaSeries,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';

export interface IndexPoint {
  evidenceHash: string;
  observedAt: number;
  indexE6: string;
}

const E6 = 1_000_000;

export default function IndexChart({ points, lowerE6, upperE6 }: {
  points: IndexPoint[];
  lowerE6?: string;
  upperE6?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);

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
        vertLines: { color: 'rgba(255,255,255,0.05)' },
        horzLines: { color: 'rgba(255,255,255,0.05)' },
      },
      rightPriceScale: { borderColor: 'rgba(255,255,255,0.15)' },
      timeScale: {
        borderColor: 'rgba(255,255,255,0.15)',
        timeVisible: true,
        secondsVisible: true,
      },
      crosshair: {
        vertLine: { color: 'rgba(255,255,255,0.25)', labelBackgroundColor: '#d2582b' },
        horzLine: { color: 'rgba(255,255,255,0.25)', labelBackgroundColor: '#d2582b' },
      },
      localization: {
        priceFormatter: (v: number) => v.toFixed(4),
      },
    });

    const series = chart.addSeries(AreaSeries, {
      lineColor: '#e0653a',
      topColor: 'rgba(224,101,58,0.22)',
      bottomColor: 'rgba(224,101,58,0.02)',
      lineWidth: 2,
      priceLineVisible: false,
      crosshairMarkerRadius: 3,
    });

    chartRef.current = chart;
    seriesRef.current = series;
    markersRef.current = createSeriesMarkers(series, []);
    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;

    series.setData(
      points.map((p) => ({ time: p.observedAt as UTCTimestamp, value: Number(p.indexE6) / E6 }))
    );
    markersRef.current?.setMarkers(
      points.length
        ? [{
            time: points[points.length - 1].observedAt as Time,
            position: 'inBar',
            shape: 'circle',
            color: '#e0653a',
            size: 1.2,
          }]
        : []
    );
    if (lowerE6) {
      series.createPriceLine({
        price: Number(lowerE6) / E6,
        color: 'rgba(255,255,255,0.3)',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: 'LOWER',
      });
    }
    if (upperE6) {
      series.createPriceLine({
        price: Number(upperE6) / E6,
        color: 'rgba(224,101,58,0.5)',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: 'UPPER',
      });
    }
    chart.timeScale().fitContent();
  }, [points, lowerE6, upperE6]);

  return (
    <div
      ref={hostRef}
      className="term-index-chart"
      role="img"
      aria-label={`Benchmark index history, ${points.length} anchored observations`}
    />
  );
}
