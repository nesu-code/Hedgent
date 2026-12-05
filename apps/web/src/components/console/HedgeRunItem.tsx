import type { ReactNode } from 'react';
import type { HedgeRun } from '../../lib/api';
import { sideTech } from '../../lib/sides';
import { formatMicros, shortId } from '../../lib/format';
import { Hint } from '../ui/Hint';
import { ExtLink as Ext, StateChip, sideClass } from './primitives';

function Step({ label, done, children }: { label: ReactNode; done: boolean; children: ReactNode }) {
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
  const paid = run.payment ? formatMicros(run.payment.debitedMicros) : null;
  const entry = run.fill?.totalMicros ? formatMicros(run.fill.totalMicros) : null;
  const payout = run.redemption?.payoutMicros ? formatMicros(run.redemption.payoutMicros) : null;
  const billNet = run.billComparisonMicros ? formatMicros(run.billComparisonMicros) : null;

  return (
    <details className="term-run">
      <summary className="term-run-head">
        <span className="term-mono" title={run.jobId}>{shortId(run.jobId)}</span>
        <StateChip state={run.state} />
        <span className={sideClass(run.decision?.side)}>
          {sideTech(run.decision?.side)}
        </span>
        <span className="term-run-reason">{run.decision?.reason ?? run.guardReason ?? ''}</span>
        <span className="term-run-meta">
          {paid ? `$${paid} paid` : ''}{run.fill?.units ? ` · ${run.fill.units}u` : ''}
        </span>
      </summary>

      <ol className="term-chain">
        <Step label={<>01 / <Hint term="x402">Pay per request</Hint></>} done={!!run.payment}>
          {run.payment ? (
            <>
              <span>${paid} USDC · {run.payment.inputTokens ?? '?'} in / {run.payment.outputTokens ?? '?'} out tokens</span>
              <Ext href={run.payment.hashscanUrl}>{run.payment.transactionId}</Ext>
            </>
          ) : <span className="term-dim">No payment receipt</span>}
        </Step>

        <Step label={<>02 / Model <Hint term="decision">decision</Hint></>} done={!!run.decision}>
          {run.decision ? (
            <>
              <span className={sideClass(run.decision.side)}>{sideTech(run.decision.side)}</span>
              <span>{run.decision.reason}</span>
              {run.decision.hcsTopicId && (
                <Ext href={run.decision.hcsTopicUrl}>
                  HCS {run.decision.hcsTopicId}#{run.decision.hcsSequence}
                </Ext>
              )}
            </>
          ) : <span className="term-dim">{run.guardReason ?? 'No decision recorded'}</span>}
        </Step>

        <Step label={<>03 / <Hint term="order">Purchase</Hint></>} done={!!run.fill}>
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

        <Step label={<>04 / <Hint term="redeem">Redemption</Hint></>} done={!!run.redemption}>
          {run.redemption ? (
            <>
              <span>${payout} payout{run.redemption.units ? ` · ${run.redemption.units} units` : ''}</span>
              <Ext href={run.redemption.hashscanUrl}>redeem tx</Ext>
            </>
          ) : <span className="term-dim">Not redeemed</span>}
        </Step>

        <Step label={<>05 / <Hint term="netBill">Net cost</Hint></>} done={!!run.billComparisonMicros}>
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
