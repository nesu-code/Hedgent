import type { Market } from '../../lib/api';
import { formatDuration, formatMicros } from '../../lib/format';

const STATUS_LABEL: Record<Market['status'], string> = {
  open: 'OPEN',
  settling: 'SETTLING',
  settled: 'SETTLED',
  unsettled: 'UNSETTLED',
};

const STATUS_TONE: Record<Market['status'], string> = { open: 'ok', settling: 'warn', settled: 'idle', unsettled: 'bad' };

export default function MarketList({ markets, selected, onSelect, now }: {
  markets: Market[];
  selected: string | null;
  onSelect: (address: string) => void;
  now: number;
}) {
  return (
    <ul className="trade-markets" aria-label="Markets">
      {markets.map((m) => (
        <li key={m.address}>
          <button
            type="button"
            className={`trade-market${selected === m.address ? ' is-selected' : ''}`}
            aria-pressed={selected === m.address}
            onClick={() => onSelect(m.address)}
          >
            <span className="trade-market-top">
              <span className="term-mono">{m.seriesId}</span>
              <span className={`term-chip term-chip--${STATUS_TONE[m.status]}`}>{STATUS_LABEL[m.status]}</span>
            </span>
            <span className="trade-market-row">
              <span>Index {m.index ? formatMicros(m.index.indexE6) : '—'}</span>
              <span>Band {formatMicros(m.lowerE6)}–{formatMicros(m.upperE6)}</span>
            </span>
            <span className="trade-market-row term-dim">
              <span>
                {m.payouts
                  ? `Paid LONG $${formatMicros(m.payouts.longMicros)} · SHORT $${formatMicros(m.payouts.shortMicros)}`
                  : m.fairMicros
                    ? `Fair LONG $${formatMicros(m.fairMicros.long)} · SHORT $${formatMicros(m.fairMicros.short)}`
                    : 'No index yet'}
              </span>
              <span>{m.status === 'open' ? `closes in ${formatDuration(m.expiry - now)}` : ''}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
