import { useMemo, useState } from 'react';
import { Liveline, type LivelinePoint } from 'liveline';
import type { IndexPoint, Market, PriceInfo, Trade } from '../../lib/api';
import { formatLeft } from '../../lib/format';
import { formatPrice, fmtCurrent, priceFromIndex } from '../../lib/price';

const ACCENT = '#d2582b';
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
    return [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time, value }));
  }, [history, info]);
  const latest = data.length ? data[data.length - 1].value : info.current ?? info.baseline;
  const open = market.status === 'open';

  // Window choices: only those shorter than the data we have, plus "All".
  const span = data.length ? Math.max(now - data[0].time, 300) : 300;
  const windows = useMemo(() => [
    ...[{ label: '15m', secs: 900 }, { label: '1h', secs: 3600 }, { label: '6h', secs: 21600 }].filter((w) => w.secs < span),
    { label: 'All', secs: Math.ceil(span * 1.05) },
  ], [span]);
  const [picked, setPicked] = useState<number | null>(null);
  const windowSecs = picked !== null && windows.some((w) => w.secs === picked) ? picked : windows[windows.length - 1].secs;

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
          {data.length > 1 && (
            <Liveline
              data={data}
              value={latest}
              theme="dark"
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
              referenceLine={{ value: info.baseline, label: `Open ${formatPrice(info, info.baseline)}` }}
              formatValue={(v) => formatPrice(info, v)}
              formatTime={fmtClock}
            />
          )}
        </div>
        {!loading && data.length < 2 && <p className="chart-empty">{data.length ? 'Collecting price readings...' : 'No price readings yet for this market.'}</p>}
      </div>
      <div className="chart-foot num muted">
        {history.length ? `${fmtCurrent(market)} now · ${trades.length} trades` : 'Waiting for the first price reading'}
      </div>
    </section>
  );
}
