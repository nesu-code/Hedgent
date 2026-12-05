import type { HedgeRun } from '../../lib/api';
import { sideTech } from '../../lib/sides';
import { formatMicros, shortId } from '../../lib/format';
import { Hint } from '../ui/Hint';
import { ExtLink, StateChip } from './primitives';

/** Guardrail verdict from fields the proof API returns; older runs may lack all of them. */
function guardrail(run: HedgeRun): { label: string; tone: string; detail: string | null } {
  if (run.guardReason) return { label: 'Blocked', tone: 'down', detail: run.guardReason };
  if (run.fill || run.submission) return { label: 'Passed', tone: 'up', detail: null };
  if (run.decision) return { label: 'Pending', tone: 'warn', detail: null };
  return { label: 'n/a', tone: '', detail: null };
}

function order(run: HedgeRun): { label: string; tone: string; href: string | null } {
  if (run.fill) return { label: `Filled ${run.fill.units ?? ''}u`.trim(), tone: 'up', href: run.fill.hashscanUrl };
  if (run.submission) return { label: `Submitted · ${run.submission.state}`, tone: 'warn', href: run.submission.hashscanUrl };
  return { label: 'No order', tone: '', href: null };
}

/** One row per agent hedge run: decision, guardrail verdict, order, and the x402 payments behind it (inference and, when bought, the index snapshot). */
export default function AgentRuns({ runs }: { runs: HedgeRun[] }) {
  return (
    <div className="tbl-wrap">
      <table className="tbl num agents-tbl">
        <thead><tr><th><Hint term="hedgeRun">Agent run</Hint></th><th><Hint term="decision">Decision</Hint></th><th><Hint term="guardrail">Spend check (guardrail)</Hint></th><th><Hint term="order">Purchase</Hint></th><th><Hint term="payments">Payments (x402)</Hint></th></tr></thead>
        <tbody>
          {runs.map((r) => {
            const g = guardrail(r);
            const o = order(r);
            const side = r.decision?.side;
            return (
              <tr key={r.jobId}>
                <td><span title={r.jobId}>{shortId(r.jobId)}</span> <StateChip state={r.state} /></td>
                <td className="agents-why">
                  {r.decision ? (
                    <>
                      <span className={`chip ${side === 'LONG' ? 'up' : side === 'SHORT' ? 'down' : ''}`}>{sideTech(side)}</span>
                      <span className="muted">{r.decision.reason}</span>
                    </>
                  ) : <span className="dim">No decision recorded</span>}
                </td>
                <td>
                  <span className={`chip ${g.tone}`}>{g.label}</span>
                  {g.detail && <div className="muted agents-sub">{g.detail}</div>}
                </td>
                <td>
                  <span className={o.tone}>{o.label}</span>
                  {o.href && <> <ExtLink href={o.href}>tx</ExtLink></>}
                </td>
                <td>
                  {r.payment ? (
                    <>
                      <span>${formatMicros(r.payment.debitedMicros)} USDC</span> <span className="muted">inference</span>
                      <div className="muted agents-sub">
                        {r.payment.inputTokens ?? '?'} in / {r.payment.outputTokens ?? '?'} out · <ExtLink href={r.payment.hashscanUrl}>receipt</ExtLink>
                      </div>
                    </>
                  ) : <span className="dim">No inference payment on record</span>}
                  {r.dataPurchase ? (
                    <div className="agents-sub">
                      <span>${formatMicros(r.dataPurchase.debitedMicros)} USDC</span> <span className="muted">index snapshot · <ExtLink href={r.dataPurchase.hashscanUrl}>receipt</ExtLink></span>
                    </div>
                  ) : <div className="dim agents-sub">No snapshot purchase</div>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
