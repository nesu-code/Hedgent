import { useCallback, useState, type ReactNode } from 'react';
import type { Market } from '../../lib/api';
import { formatDuration, formatLeft, formatUtc } from '../../lib/format';
import { marketName, marketTicker } from '../../lib/market';
import { fmtCurrent, fmtRange, marketQuestion, priceMove } from '../../lib/price';
import { marketBlurb } from '../../lib/glossary';
import { useDemoMode } from '../../lib/demo';
import { useDismiss } from '../app/AppShell';

export const STATUS: Record<Market['status'], { label: string; tone: string }> = {
  open: { label: 'Open', tone: 'up' },
  settling: { label: 'Settling', tone: 'warn' },
  settled: { label: 'Settled', tone: '' },
  unsettled: { label: 'Unsettled', tone: 'down' },
};

function Stat({ label, value, big }: { label: ReactNode; value: ReactNode; big?: boolean }) {
  return (
    <div className={big ? 'stat big' : 'stat'}>
      <span>{label}</span>
      <span>{value}</span>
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
            return (
              <button key={m.address} type="button" role="option" title={m.seriesId} aria-selected={m.address === current.address} onClick={() => { onSelect(m.address); close(); }}>
                <span className="av" aria-hidden="true">{marketTicker(m).slice(0, 1)}</span>
                <span className="nm"><b>{marketTicker(m)}</b><small>{marketBlurb(m.underlying)}</small></span>
                <span className="px-r num">
                  {fmtCurrent(m)}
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

/** Market header: switcher, the question, then three plain stats: price now, time left, and the range the payout scales across. */
export default function MarketHeader({ markets, market, onSelect, now }: { markets: Market[]; market: Market; onSelect: (a: string) => void; now: number }) {
  const change = priceMove(market);
  const status = STATUS[market.status];
  const tone = change === null || change === 0 ? '' : change > 0 ? 'up' : 'down';
  const open = market.status === 'open';
  const demo = useDemoMode();

  return (
    <section className="t-frame mkt-bar" aria-label="Market">
      <MarketSwitcher markets={markets} current={market} onSelect={onSelect} now={now} />
      <div className="t-stats">
        <Stat big label="Price now" value={market.index === null ? <span className="skel" style={{ width: 80 }} aria-label="No price yet" /> : <>{fmtCurrent(market)}{change !== null && <span className={`chip ${tone}`} style={{ marginLeft: 10, verticalAlign: 'middle' }}>{change >= 0 ? '+' : ''}{change.toFixed(2)}%</span>}</>} />
        <Stat label={open && !demo ? 'Ends in' : open ? 'Ends' : 'Ended'} value={open && !demo ? formatLeft(market.expiry - now) : formatUtc(market.expiry).slice(0, 16)} />
        <Stat label="Pays out between" value={fmtRange(market)} />
      </div>
      <span className={`chip ${status.tone}`} style={{ marginLeft: 'auto' }}>{demo ? (open ? 'Snapshot' : market.status === 'settling' ? 'Ended' : status.label) : status.label}</span>
      <p className="mkt-blurb">{marketQuestion(market, now)}</p>
    </section>
  );
}
