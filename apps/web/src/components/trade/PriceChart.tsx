import { useMemo, useState } from 'react';
import { Liveline, type CandlePoint, type LivelinePoint } from 'liveline';
import type { IndexPoint, Market, PriceInfo, Trade } from '../../lib/api';
import { formatLeft } from '../../lib/format';
import { formatPrice, fmtCurrent, priceFromIndex, referenceLabel } from '../../lib/price';

const ACCENT = '#d2582b';
/** Nice candle widths in seconds; the chart picks the one that gives about 30 candles in view. */
const CANDLE_SECS = [60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 43200, 86400];

/**
 * Bucket readings into OHLC candles. Each candle opens at the previous close so gaps stay continuous, and a bucket
 * with no reading (the keeper only records a reading when the price moves) becomes a flat candle at the last
 * price, so the series is never broken by holes.
 */
function buildCandles(data: LivelinePoint[], width: number): CandlePoint[] {
  const out: CandlePoint[] = [];
  for (const p of data) {
    const t = Math.floor(p.time / width) * width;
    let last = out[out.length - 1];
    while (last && t - last.time > width) {
      const flat = last.close;
      out.push({ time: last.time + width, open: flat, high: flat, low: flat, close: flat });
      last = out[out.length - 1];
    }
    if (last && last.time === t) {
      last.high = Math.max(last.high, p.value);
      last.low = Math.min(last.low, p.value);
      last.close = p.value;
    } else {
      const open = last ? last.close : p.value;
      out.push({ time: t, open, high: Math.max(open, p.value), low: Math.min(open, p.value), close: p.value });
    }
  }
  return out;
}

/** Candle width: at least ~4 readings per candle (from the median gap) and no more than ~40 candles in view. */
function pickCandleSecs(data: LivelinePoint[], windowSecs: number): number {
  const gaps = data.slice(1).map((p, i) => p.time - data[i].time).filter((g) => g > 0).sort((a, b) => a - b);
  const median = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 60;
  const wanted = Math.max(60, median * 4, windowSecs / 40);
  return CANDLE_SECS.find((c) => c >= wanted) ?? CANDLE_SECS[CANDLE_SECS.length - 1];
}

const fmtClock = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * The real price the market follows (BTC in dollars, GPU per hour, odds in %), drawn as a live line
 * (liveline: smooth motion, pulsing live dot, momentum colour, scrub to read any moment). The dashed
 * reference line marks the price at open.
 */
export default function PriceChart({ market, info, history, trades, now, loading = false }: {
  market: Market;
  info: PriceInfo;
  history: IndexPoint[];
  trades: Trade[];
  now: number;
  loading?: boolean;
}) {
  const data = useMemo<LivelinePoint[]>(() => {
    const byTime = new Map<number, number>();
    for (const p of history) byTime.set(p.observedAt, priceFromIndex(info, Number(p.indexE6) / 1e6));
    const pts = [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time, value }));
    // The keeper only records a reading when the price moves, so an unchanged price is drawn flat up to now.
    const last = pts[pts.length - 1];
    const end = market.status === 'open' ? Math.floor(now / 15) * 15 : market.expiry;
    if (last && end > last.time) pts.push({ time: end, value: last.value });
    return pts;
  }, [history, info, now, market.status, market.expiry]);
  // liveline stretches any range, so a price that has not moved at all is drawn as a plain flat line instead.
  const flat = data.length > 0 && data.every((p) => Math.abs(p.value / data[0].value - 1) < 1e-5);
  const latest = data.length ? data[data.length - 1].value : info.current ?? info.baseline;
  const open = market.status === 'open';

  // Window choices: only those shorter than the data we have, plus "All".
  const span = data.length ? Math.max(now - data[0].time, 300) : 300;
  const windows = useMemo(() => [
    ...[{ label: '15m', secs: 900 }, { label: '1h', secs: 3600 }, { label: '6h', secs: 21600 }].filter((w) => w.secs < span),
    { label: 'All', secs: Math.ceil(span * 1.05) },
  ], [span]);
  const [picked, setPicked] = useState<number | null>(null);
  const [showLine, setShowLine] = useState(true);
  const windowSecs = picked !== null && windows.some((w) => w.secs === picked) ? picked : windows[windows.length - 1].secs;

  const candleSecs = useMemo(() => pickCandleSecs(data, windowSecs), [data, windowSecs]);
  const allCandles = useMemo(() => buildCandles(data, candleSecs), [data, candleSecs]);
  const liveCandle = allCandles[allCandles.length - 1];
  const candles = allCandles.slice(0, -1);

  const left = market.expiry - now;
  const caption = market.status === 'open' && left > 0
    ? `Where will the price be when this ends in ${formatLeft(left)}? Dashed line = price at open.`
    : 'How the price moved while this market was open. Dashed line = price at open.';
  return (
    <section className="t-frame" aria-label="Price chart">
      <div className="fh">
        <h2>{info.label}</h2>
        <div className="chart-legend num">
          <span className="dim">live price · drag to read any moment</span>
        </div>
      </div>
      <p className="chart-cap muted">{caption}</p>
      <div className="chart-box">
        {loading && !history.length && <span className="skel block" aria-label="Loading chart" />}
        <div className="chart-host" role="img" aria-label={`${info.label} over time, ${trades.length} trades`}>
          {flat && data.length > 0 && (
            <div className="chart-flat">
              <svg viewBox="0 0 100 2" preserveAspectRatio="none" aria-hidden="true"><line x1="0" y1="1" x2="100" y2="1" /></svg>
              <span className="chart-flat-badge num">{formatPrice(info, latest)}</span>
              <span className="chart-flat-note muted">Unchanged since the market opened</span>
            </div>
          )}
          {!flat && data.length > 1 && (
            <Liveline
              data={data}
              value={latest}
              theme="dark"
              mode="candle"
              candles={candles}
              candleWidth={candleSecs}
              liveCandle={liveCandle}
              lineMode={showLine}
              lineData={data}
              lineValue={latest}
              onModeChange={(m) => setShowLine(m === 'line')}
              color={ACCENT}
              window={windowSecs}
              windows={windows}
              onWindowChange={setPicked}
              windowStyle="rounded"
              paused={!open}
              pulse={open}
              momentum
              fill
              grid
              scrub
              exaggerate
              badge
              referenceLine={{ value: info.baseline, label: referenceLabel(market, info) }}
              formatValue={(v) => formatPrice(info, v)}
              formatTime={fmtClock}
            />
          )}
        </div>
        {!loading && data.length < 2 && !flat && <p className="chart-empty">{data.length ? 'Collecting price readings...' : 'No price readings yet for this market.'}</p>}
      </div>
      <div className="chart-foot num muted">
        {history.length ? `${fmtCurrent(market)} now · ${trades.length} trades` : 'Waiting for the first price reading'}
      </div>
    </section>
  );
}
