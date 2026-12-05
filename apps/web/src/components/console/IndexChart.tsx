import { useEffect, useRef } from 'react';
import {
  AreaSeries,
  createChart,
  createSeriesMarkers,
  type AutoscaleInfo,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { IndexPoint, PriceInfo } from '../../lib/api';
import { formatPrice } from '../../lib/price';


const E6 = 1_000_000;

/** Index history; with `price` the axis, band lines and readings are shown as prices instead. */
export default function IndexChart({ points, lowerE6, upperE6, price }: {
  points: IndexPoint[];
  price?: PriceInfo | null;
  lowerE6?: string;
  upperE6?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  // Index 100 maps to the opening price, so price = index * baseline / 100.
  const k = price ? price.baseline / 100 : 1;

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

    chart.applyOptions({ localization: { priceFormatter: (v: number) => (price ? formatPrice(price, v) : v.toFixed(4)) } });
    series.setData(
      points.map((p) => ({ time: p.observedAt as UTCTimestamp, value: (Number(p.indexE6) / E6) * k }))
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
    chart.timeScale().fitContent();
  }, [points, price, k]);

  // Settlement band reference lines. Removed on change so they never stack.
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    const band = [
      { e6: lowerE6, title: 'LOWER', color: 'rgba(255,255,255,0.3)' },
      { e6: upperE6, title: 'UPPER', color: 'rgba(224,101,58,0.5)' },
    ];
    const lines = band
      .filter((b): b is typeof b & { e6: string } => !!b.e6)
      .map((b) => series.createPriceLine({
        price: (Number(b.e6) / E6) * k,
        color: b.color,
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: b.title,
      }));
    // Keep the whole band on screen so the index reads relative to its settlement range.
    const lo = lowerE6 ? (Number(lowerE6) / E6) * k : null;
    const hi = upperE6 ? (Number(upperE6) / E6) * k : null;
    series.applyOptions({
      autoscaleInfoProvider: (base: () => AutoscaleInfo | null) => {
        const info = base();
        if (!info?.priceRange || lo === null || hi === null) return info;
        return {
          ...info,
          priceRange: {
            minValue: Math.min(info.priceRange.minValue, lo),
            maxValue: Math.max(info.priceRange.maxValue, hi),
          },
        };
      },
    });
    return () => lines.forEach((line) => series.removePriceLine(line));
  }, [lowerE6, upperE6, k]);

  return (
    <div
      ref={hostRef}
      className="term-index-chart"
      role="img"
      aria-label={`${price ? 'Price' : 'Benchmark index'} history, ${points.length} anchored observations`}
    />
  );
}
