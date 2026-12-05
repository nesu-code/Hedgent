import type { Manifest, Proof } from '../../lib/api';
import { formatDuration } from '../../lib/format';
import { Hint } from '../ui/Hint';
import { Card, ExtLink, StateChip } from './primitives';

function pendingMessage(manifest: Manifest | null, hasSeries: boolean, now: number): string {
  if (!hasSeries) return 'Waiting for a benchmark series.';
  if (manifest && manifest.expiry > now) return `Open — settles after expiry (${formatDuration(manifest.expiry - now)} left).`;
  return 'Past expiry. Waiting for the operator to publish the final index and settle.';
}

export default function SettlementCard({ settlement, manifest, hasSeries, now }: {
  settlement: Proof['settlement'] | undefined;
  manifest: Manifest | null;
  hasSeries: boolean;
  now: number;
}) {
  return (
    <Card id="term-settle-h" title={<Hint term="settlement">Settlement</Hint>}>
      {settlement ? (
        <div className="term-settle">
          <StateChip state={settlement.state} />
          <ExtLink href={settlement.hashscanUrl}>View on HashScan</ExtLink>
        </div>
      ) : <p className="term-note">{pendingMessage(manifest, hasSeries, now)}</p>}
    </Card>
  );
}
