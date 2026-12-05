import { useCallback, useState, type ReactNode } from 'react';
import type { Market } from '../../lib/api';
import { formatDuration, formatUtc } from '../../lib/format';
import { band, claimPrice, indexValue, marketName, marketTicker, underlyingUsd, usd } from '../../lib/market';
import { marketBlurb } from '../../lib/glossary';
import { useDismiss } from '../app/AppShell';
import { Hint, InfoTip } from '../ui/Hint';

export const STATUS: Record<Market['status'], { label: string; tone: string }> = {
  open: { label: 'Open', tone: 'up' },
  settling: { label: 'Settling', tone: 'warn' },
  settled: { label: 'Settled', tone: '' },
  unsettled: { label: 'Unsettled', tone: 'down' },
};

function Stat({ label, value, tone }: { label: ReactNode; value: string; tone?: string }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <span className={tone}>{value}</span>
    </div>
  );
}

function MarketSwitcher({ markets, current, onSelect, now }: { markets: Market[]; current: Market; onSelect: (a: string) => void; now: number }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss<HTMLDivElement>(open, close);
  return (
    <div className="switch-wrap" ref={ref}>
      <button type="button" className="asset-switch" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="av" aria-hidden="true">{marketTicker(current).slice(0, 1)}</span>
        <span>{marketTicker(current)}<small className="muted"> · {marketName(current)}</small></span>
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="m3.5 5.25 3.5 3.5 3.5-3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className="t-menu asset-menu" role="listbox" aria-label="Choose market">
          {markets.map((m) => {
            const idx = indexValue(m);
            return (
              <button key={m.address} type="button" role="option" title={m.seriesId} aria-selected={m.address === current.address} onClick={() => { onSelect(m.address); close(); }}>
                <span className="av" aria-hidden="true">{marketTicker(m).slice(0, 1)}</span>
                <span className="nm"><b>{marketTicker(m)}</b><small>{marketBlurb(m.underlying)}</small></span>
                <span className="px-r num">
                  {idx === null ? '—' : idx.toFixed(2)}
                  <small className={m.status === 'open' ? 'dim' : STATUS[m.status].tone}>{m.status === 'open' ? `closes in ${formatDuration(m.expiry - now)}` : STATUS[m.status].label}</small>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Market header: switcher, index and its move, band, expiry countdown, fair LONG/SHORT. */
export default function MarketHeader({ markets, market, onSelect, now }: { markets: Market[]; market: Market; onSelect: (a: string) => void; now: number }) {
  const idx = indexValue(market);
  const change = idx === null ? null : idx - 100;
  const gpu = underlyingUsd(market);
  const long = claimPrice(market, 'LONG');
  const short = claimPrice(market, 'SHORT');
  const status = STATUS[market.status];
  const { lower, upper } = band(market);
  const tone = change === null || change === 0 ? '' : change > 0 ? 'up' : 'down';

  return (
    <section className="t-frame mkt-bar" aria-label="Market">
      <MarketSwitcher markets={markets} current={market} onSelect={onSelect} now={now} />
      <div className="bigpx num">
        {idx === null ? <span className="skel" style={{ width: 80 }} aria-label="No index yet" /> : idx.toFixed(2)}
        {change !== null && <span className={`chip ${tone}`} style={{ marginLeft: 10, verticalAlign: 'middle' }}>{change >= 0 ? '+' : ''}{change.toFixed(2)}%</span>}
        <InfoTip term="index" />
      </div>
      <div className="t-stats">
        <Stat label={<><Hint term="band">Band</Hint> (LONG $0 → $1)</>} value={`${lower} → ${upper}`} />
        <Stat label={<Hint term="expiry">{market.status === 'open' ? 'Expires in' : 'Expired'}</Hint>} value={market.status === 'open' ? formatDuration(market.expiry - now) : formatUtc(market.expiry).slice(0, 16)} />
        <Stat label={<><Hint term="fairValue">Fair</Hint> <Hint term="long">LONG</Hint></>} value={long === null ? '—' : usd(long, 3)} tone="up" />
        <Stat label={<><Hint term="fairValue">Fair</Hint> <Hint term="short">SHORT</Hint></>} value={short === null ? '—' : usd(short, 3)} tone="down" />
        {gpu !== null && <Stat label="H100 / GPU-hr" value={usd(gpu, 3)} />}
      </div>
      <span className={`chip ${status.tone}`} style={{ marginLeft: 'auto' }}>{status.label}</span>
      <p className="mkt-blurb">{marketBlurb(market.underlying)}. LONG wins if the index ends high, SHORT if it ends low.</p>
    </section>
  );
}
