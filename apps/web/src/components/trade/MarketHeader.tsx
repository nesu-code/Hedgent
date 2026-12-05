import { useState } from 'react';
import type { Market } from '../../lib/api';
import { formatDuration } from '../../lib/format';
import { claimPrice, indexValue, marketName, marketTicker, underlyingUsd, usd } from '../../lib/market';

const STATUS: Record<Market['status'], { label: string; tone: string }> = {
  open: { label: 'Open', tone: 'ok' },
  settling: { label: 'Settling', tone: 'warn' },
  settled: { label: 'Settled', tone: 'idle' },
  unsettled: { label: 'Unsettled', tone: 'bad' },
};

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="px-stat">
      <span className="px-stat-label">{label}</span>
      <span className={`px-stat-value${tone ? ` px-${tone}` : ''}`}>{value}</span>
    </div>
  );
}

function MarketPicker({ markets, current, onSelect, now }: { markets: Market[]; current: Market; onSelect: (a: string) => void; now: number }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="px-picker">
      <button type="button" className="px-picker-btn" aria-expanded={open} aria-haspopup="listbox" onClick={() => setOpen((v) => !v)}>
        <span className="px-ticker">{marketTicker(current)}</span>
        <span className="px-picker-name">{marketName(current)}</span>
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <ul className="px-picker-menu" role="listbox" aria-label="Markets">
          {markets.map((m) => (
            <li key={m.address}>
              <button
                type="button"
                role="option"
                aria-selected={m.address === current.address}
                className="px-picker-item"
                onClick={() => { onSelect(m.address); setOpen(false); }}
              >
                <span><b>{marketTicker(m)}</b> {marketName(m)}</span>
                <span className="term-dim">{m.status === 'open' ? `closes in ${formatDuration(m.expiry - now)}` : STATUS[m.status].label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function MarketHeader({ markets, market, onSelect, now }: { markets: Market[]; market: Market; onSelect: (a: string) => void; now: number }) {
  const idx = indexValue(market);
  const change = idx === null ? null : idx - 100;
  const gpu = underlyingUsd(market);
  const long = claimPrice(market, 'LONG');
  const short = claimPrice(market, 'SHORT');
  const status = STATUS[market.status];

  return (
    <section className="px-header" aria-label="Market">
      <MarketPicker markets={markets} current={market} onSelect={onSelect} now={now} />
      <div className="px-stats">
        <Stat label="Index" value={idx === null ? '—' : idx.toFixed(2)} />
        <Stat
          label="Since open"
          value={change === null ? '—' : `${change >= 0 ? '+' : ''}${change.toFixed(2)}%`}
          tone={change === null || change === 0 ? undefined : change > 0 ? 'up' : 'down'}
        />
        {gpu !== null && <Stat label="H100 / GPU-hr" value={usd(gpu, 3)} />}
        <Stat label="LONG" value={long === null ? '—' : usd(long, 3)} tone="up" />
        <Stat label="SHORT" value={short === null ? '—' : usd(short, 3)} tone="down" />
        <Stat label={market.status === 'open' ? 'Closes in' : 'Status'} value={market.status === 'open' ? formatDuration(market.expiry - now) : status.label} />
      </div>
      <span className={`term-chip term-chip--${status.tone}`}>{status.label}</span>
    </section>
  );
}
