export interface HedgeRun {
  jobId: string;
  state: string;
  guardReason: string | null;
  payment: {
    transactionId: string;
    hashscanUrl: string | null;
    debitedMicros: string;
    inputTokens: number | null;
    outputTokens: number | null;
    consensusTimestamp: string | null;
  } | null;
  decision: {
    side: string;
    reason: string;
    hcsTopicId: string | null;
    hcsSequence: string | null;
    hcsTopicUrl: string | null;
  } | null;
  fill: {
    transactionHash: string;
    hashscanUrl: string | null;
    units: string | null;
    totalMicros: string | null;
    gasFeeWeiDecimal: string | null;
    networkFeeTinybars: string | null;
  } | null;
  submission: { state: string; hashscanUrl: string | null } | null;
  redemption: {
    transactionHash: string | null;
    hashscanUrl: string | null;
    side: number | null;
    units: string | null;
    payoutMicros: string | null;
  } | null;
  billComparisonMicros: string | null;
  billComparisonMode: string | null;
}

export function decimal(value: string) {
  const n = BigInt(value);
  return `${n / 1_000_000n}.${(n % 1_000_000n).toString().padStart(6, '0')}`;
}

export function shortId(id: string) {
  return id.length > 13 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

const STATE_TONE: Record<string, string> = {
  FILLED: 'ok',
  CONFIRMED: 'ok',
  SUBMITTED: 'warn',
  RESERVED: 'warn',
  DECIDING: 'warn',
  REVERTED: 'bad',
  REJECTED: 'bad',
  HOLD: 'idle',
};

export function StateChip({ state }: { state: string }) {
  return <span className={`term-chip term-chip--${STATE_TONE[state] ?? 'idle'}`}>{state}</span>;
}

function Ext({ href, children }: { href: string | null; children: React.ReactNode }) {
  if (!href) return <span className="term-dim">—</span>;
  return <a className="term-link" href={href} target="_blank" rel="noreferrer">{children} ↗</a>;
}

function Step({ label, done, children }: { label: string; done: boolean; children: React.ReactNode }) {
  return (
    <li className={`term-step${done ? ' is-done' : ''}`}>
      <span className="term-step-label">{label}</span>
      <div className="term-step-body">{children}</div>
    </li>
  );
}

/**
 * One hedge run rendered as the PRD proof chain: metered payment → model
 * decision (HCS-anchored) → fill → redemption → bill comparison.
 */
export default function HedgeRunItem({ run }: { run: HedgeRun }) {
  const paid = run.payment ? decimal(run.payment.debitedMicros) : null;
  const entry = run.fill?.totalMicros ? decimal(run.fill.totalMicros) : null;
  const payout = run.redemption?.payoutMicros ? decimal(run.redemption.payoutMicros) : null;
  const billNet = run.billComparisonMicros ? decimal(run.billComparisonMicros) : null;

  return (
    <details className="term-run">
      <summary className="term-run-head">
        <span className="term-mono" title={run.jobId}>{shortId(run.jobId)}</span>
        <StateChip state={run.state} />
        <span className={run.decision?.side === 'LONG' ? 'term-long' : run.decision?.side === 'SHORT' ? 'term-short' : 'term-dim'}>
          {run.decision?.side ?? '—'}
        </span>
        <span className="term-run-reason">{run.decision?.reason ?? run.guardReason ?? ''}</span>
        <span className="term-run-meta">
          {paid ? `$${paid} paid` : ''}{run.fill?.units ? ` · ${run.fill.units}u` : ''}
        </span>
      </summary>

      <ol className="term-chain">
        <Step label="01 / Metered payment" done={!!run.payment}>
          {run.payment ? (
            <>
              <span>${paid} USDC · {run.payment.inputTokens ?? '?'} in / {run.payment.outputTokens ?? '?'} out tokens</span>
              <Ext href={run.payment.hashscanUrl}>{run.payment.transactionId}</Ext>
            </>
          ) : <span className="term-dim">No payment receipt</span>}
        </Step>

        <Step label="02 / Model decision" done={!!run.decision}>
          {run.decision ? (
            <>
              <span className={run.decision.side === 'LONG' ? 'term-long' : 'term-short'}>{run.decision.side}</span>
              <span>{run.decision.reason}</span>
              {run.decision.hcsTopicId && (
                <Ext href={run.decision.hcsTopicUrl}>
                  HCS {run.decision.hcsTopicId}#{run.decision.hcsSequence}
                </Ext>
              )}
            </>
          ) : <span className="term-dim">{run.guardReason ?? 'No decision recorded'}</span>}
        </Step>

        <Step label="03 / Fill" done={!!run.fill}>
          {run.fill ? (
            <>
              <span>{run.fill.units} units · ${entry} premium</span>
              <Ext href={run.fill.hashscanUrl}>{run.fill.transactionHash.slice(0, 14)}…</Ext>
              <span className="term-dim">
                gas {run.fill.gasFeeWeiDecimal ?? '?'} wei · fee {run.fill.networkFeeTinybars ?? '?'} tℏ (non-USDC, separated)
              </span>
            </>
          ) : run.submission ? (
            <>
              <StateChip state={run.submission.state} />
              <Ext href={run.submission.hashscanUrl}>submitted tx</Ext>
            </>
          ) : <span className="term-dim">No fill</span>}
        </Step>

        <Step label="04 / Redemption" done={!!run.redemption}>
          {run.redemption ? (
            <>
              <span>${payout} payout{run.redemption.units ? ` · ${run.redemption.units} units` : ''}</span>
              <Ext href={run.redemption.hashscanUrl}>redeem tx</Ext>
            </>
          ) : <span className="term-dim">Not redeemed</span>}
        </Step>

        <Step label="05 / Net bill" done={!!run.billComparisonMicros}>
          {run.billComparisonMicros ? (
            <>
              <span className="term-mono">${billNet}</span>
              <span className="term-dim">
                = paid ${paid} + premium ${entry} − payout ${payout}
                {run.billComparisonMode === 'actual-transactions-with-replay-index'
                  ? ' · replay index, not realized cost movement'
                  : ' · live index'}
              </span>
            </>
          ) : <span className="term-dim">Available after a confirmed redemption</span>}
        </Step>
      </ol>
    </details>
  );
}
