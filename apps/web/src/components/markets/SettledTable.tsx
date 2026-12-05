import type { KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Market } from '../../lib/api';
import { formatUtc } from '../../lib/format';
import { marketBlurb } from '../../lib/glossary';
import { indexValue, marketTicker, usd } from '../../lib/market';
import { STATUS } from '../trade/MarketHeader';

/** Ended markets. Rows open the detail page by click or Enter/Space; below 720px they stack as cards. */
export default function SettledTable({ markets }: { markets: Market[] }) {
  const navigate = useNavigate();
  const open = (m: Market) => navigate(`/markets/${m.address}`);
  const onKey = (e: KeyboardEvent, m: Market) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(m); }
  };
  return (
    <div className="t-frame mk-table-wrap">
      <table className="tbl mk-table">
        <thead><tr><th>Market</th><th>Ended</th><th>Final index</th><th>Paid out (LONG / SHORT)</th><th>Contract</th></tr></thead>
        <tbody>
          {markets.map((m) => {
            const idx = indexValue(m);
            const s = STATUS[m.status];
            return (
              <tr key={m.address} tabIndex={0} aria-label={`${marketTicker(m)} ${m.seriesId}, open details`} onClick={() => open(m)} onKeyDown={(e) => onKey(e, m)}>
                <td data-label="Market">
                  <b>{marketTicker(m)}</b> <small className="muted">{m.seriesId}</small> {m.status !== 'settled' && <span className={`chip ${s.tone}`}>{s.label}</span>}
                  <div className="mk-blurb muted">{marketBlurb(m.underlying)}</div>
                </td>
                <td data-label="Ended" className="num">{formatUtc(m.expiry)}</td>
                <td data-label="Final index" className="num">{idx === null ? '—' : idx.toFixed(2)}</td>
                <td data-label="Paid out" className="num">
                  <span>{m.payouts ? <><span className="up">{usd(Number(m.payouts.longMicros) / 1e6, 3)}</span> / <span className="down">{usd(Number(m.payouts.shortMicros) / 1e6, 3)}</span></> : '—'}</span>
                </td>
                <td data-label="Contract"><a className="link" href={m.hashscanUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>HashScan ↗</a></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
