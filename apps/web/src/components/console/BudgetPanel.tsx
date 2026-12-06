import type { ResourceStatus } from '../../hooks/useResource';
import type { Runway, RunwayExposure } from '../../lib/api';
import { Skeleton } from './primitives';

const money = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const clamp = (n: number) => Math.max(0, Math.min(100, Number.isFinite(n) ? n : 0));

function Bar({ pct, label }: { pct: number; label: string }) {
  const v = Math.round(clamp(pct));
  return (
    <span className="cs-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-valuetext={`${v}%`}>
      <span style={{ width: `${v}%` }} />
    </span>
  );
}

function Row({ e }: { e: RunwayExposure }) {
  const s = e.scenario;
  return (
    <li className="cs-budget-row">
      <p className="cs-budget-what">
        <b>{money(e.valueUsd)}</b> at risk: {e.label}
      </p>
      <p className="cs-budget-cover">Covers <b>{Math.round(e.coveragePct)}%</b> of what it wants (it aims for {e.hedgeRatioPct}%)</p>
      <Bar pct={e.coveragePct} label={`Share of ${e.label} that is covered`} />
      {s && (
        <p className="cs-sim">
          <b>Simulation, not a result.</b> If the price moved {Math.abs(s.shiftPct)}% {s.shiftPct < 0 ? 'down' : 'up'}, it would lose {money(Math.abs(s.exposureChangeUsd))}, the cover would pay {money(s.hedgePayoutUsd)}, so the net is {s.netUsd < 0 ? '-' : ''}{money(Math.abs(s.netUsd))}.
        </p>
      )}
    </li>
  );
}

/** The agent's budget in plain words: what it protects, how much is covered, what it spent. */
export default function BudgetPanel({ runway, status, onRetry }: { runway: Runway | undefined; status: ResourceStatus; onRetry: () => void }) {
  let body;
  if (status === 'loading') body = <Skeleton lines={4} />;
  else if (status === 'error') {
    body = <p role="status" className="cs-note">Could not load the budget. <button type="button" className="t-btn sm" onClick={onRetry}>Retry</button></p>;
  } else if (!runway || !runway.profile.configured) {
    body = <p className="cs-note">No budget is set up for this agent yet.</p>;
  } else {
    const t = runway.totals;
    body = (
      <>
        <p className="cs-budget-total">
          <span><b>{money(t.exposureUsd)}</b> to protect</span>
          <span><b>{money(t.spentUsd)}</b> spent on cover so far</span>
          <span><b>{t.paidOutUsd === null ? 'Nothing' : money(t.paidOutUsd)}</b> paid back yet</span>
        </p>
        {runway.exposures.length ? <ul className="cs-budget-list">{runway.exposures.map((e) => <Row key={e.id} e={e} />)}</ul> : <p className="cs-note">Nothing to protect is listed.</p>}
        <p className="cs-fine">Cover only works inside the price range of its market. Outside that range the payout stops growing.</p>
      </>
    );
  }
  return (
    <section className="cs-section" aria-labelledby="cs-budget-h">
      <h2 id="cs-budget-h" className="cs-h2">Agent&apos;s budget</h2>
      {body}
    </section>
  );
}
