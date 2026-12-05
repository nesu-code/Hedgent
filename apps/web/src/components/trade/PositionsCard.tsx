import type { Positions } from '../../lib/api';
import { formatMicros } from '../../lib/format';
import { Card } from '../console/primitives';

export default function PositionsCard({ positions, connected }: { positions: Positions | undefined; connected: boolean }) {
  const rows = positions?.positions ?? [];
  return (
    <Card id="trade-positions-h" title="Your positions" className="term-card--runs">
      {!connected ? <p className="term-note">Connect a wallet to see your claims.</p>
        : !rows.length ? <p className="term-note">No claims yet. Buy a side or mint a pair to open a position.</p>
        : (
          <ul className="term-ledger">
            {rows.map((p) => (
              <li key={p.market}>
                <span className="term-mono">{p.seriesId}</span>
                <span className="term-long">{p.longUnits} LONG</span>
                <span className="term-short">{p.shortUnits} SHORT</span>
                <span>{p.valueMicros ? `$${formatMicros(p.valueMicros)}` : '—'} <span className="term-dim">{p.valueKind === 'redeemable' ? 'redeemable' : 'mark value'}</span></span>
                <span className="term-dim">{p.status}</span>
              </li>
            ))}
          </ul>
        )}
    </Card>
  );
}
