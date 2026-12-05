import { Link } from 'react-router-dom';
import type { ResourceStatus } from '../../hooks/useResource';
import type { Runway, RunwayExposure } from '../../lib/api';
import { formatMicros } from '../../lib/format';
import { sideTech } from '../../lib/sides';
import { Hint } from '../ui/Hint';
import { Card, ExtLink, Skeleton, StateChip } from './primitives';
import './runway.css';

const usd = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const signedUsd = (n: number) => `${n < 0 ? '-' : ''}${usd(Math.abs(n))}`;
const units = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const clampPct = (n: number) => Math.max(0, Math.min(100, Number.isFinite(n) ? n : 0));

function Bar({ pct, label }: { pct: number; label: string }) {
  const value = Math.round(clampPct(pct));
  return (
    <span className="rw-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-valuetext={`${value}%`}>
      <span style={{ width: `${value}%` }} />
    </span>
  );
}

function coverageText(e: RunwayExposure): { text: string; tone: 'ok' | 'warn' | 'idle' } {
  if (e.coveragePct >= 100) return { text: 'protected', tone: 'ok' };
  if (e.coveragePct > 0) return { text: 'partly protected', tone: 'warn' };
  return { text: 'not hedged yet', tone: 'idle' };
}

function Decision({ e }: { e: RunwayExposure }) {
  const d = e.lastDecision;
  if (!d) return <p className="rw-decision term-dim">No decision yet.</p>;
  const when = `${new Date(d.at * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  return (
    <p className="rw-decision">
      <StateChip state={d.side} />{' '}
      <span>{d.side === 'HOLD' ? `Waiting: ${d.reason}` : d.reason}</span>{' '}
      <span className="term-dim">{when}</span>
      {d.hcsUrl && <> <ExtLink href={d.hcsUrl}>proof</ExtLink></>}
      {d.txUrl && <> <ExtLink href={d.txUrl}>tx</ExtLink></>}
    </p>
  );
}

function ExposureRow({ e }: { e: RunwayExposure }) {
  const cov = coverageText(e);
  const s = e.scenario;
  return (
    <li className="rw-row">
      <div className="rw-main">
        <b className="rw-label">{e.label}</b>
        <span className="term-mono">{usd(e.valueUsd)}</span>
        <span className="term-dim">Hurts when price {e.hurtsWhen === 'up' ? 'rises' : 'falls'}</span>
      </div>
      <div className="rw-hedge">
        <div className="rw-hedge-top">
          <span className={e.side === 'LONG' ? 'term-long' : 'term-short'}>{sideTech(e.side)} ×{units(e.targetUnits)} <Hint term="claim">claims</Hint></span>
          <span className={`term-chip term-chip--${cov.tone}`}>{cov.text}</span>
        </div>
        <Bar pct={e.coveragePct} label={`Coverage for ${e.label}`} />
        <span className="term-dim">
          {units(e.hedgedUnits)} of {units(e.targetUnits)} held ({Math.round(e.coveragePct)}%) · target {e.hedgeRatioPct}% of exposure
        </span>
      </div>
      <div className="rw-market">
        <span className="term-dim">Market</span>
        {e.market
          ? <Link className="term-link" to={`/app?market=${e.market.address}`}>{e.market.seriesId} · {e.market.status}</Link>
          : <span className="term-dim">no open market yet</span>}
        <span className="term-dim">spent ${formatMicros(e.spentMicros)} · paid out {e.paidOutMicros === null ? '—' : `$${formatMicros(e.paidOutMicros)}`}</span>
      </div>
      <Decision e={e} />
      {s && (
        <p className="rw-scenario">
          <b>{s.label}:</b> if the price moved {s.shiftPct}% against you, you would lose {usd(Math.abs(s.exposureChangeUsd))}, the hedge would pay {usd(s.hedgePayoutUsd)}, net {signedUsd(s.netUsd)}.
        </p>
      )}
    </li>
  );
}

function Empty() {
  return (
    <div className="rw-empty">
      <b>No exposure profile yet</b>
      <p className="term-note">
        Tell the agent what to protect: list the costs and assets whose price moves hurt you, each with its dollar size.
        Copy <code>docs/exposures.example.json</code>, edit it, and point the server at your file with the
        {' '}<code>HEDGENT_EXPOSURES_FILE</code> environment variable. Then restart the server.
      </p>
    </div>
  );
}

export default function RunwayPanel({ runway, status, onRetry }: { runway: Runway | undefined; status: ResourceStatus; onRetry: () => void }) {
  let body;
  if (status === 'loading') body = <Skeleton lines={4} />;
  else if (status === 'error') {
    body = (
      <p role="status" className="term-note">
        Could not load the runway. <button type="button" className="t-btn sm" onClick={onRetry}>Retry</button>
      </p>
    );
  } else if (!runway || !runway.profile.configured) body = <Empty />;
  else {
    const t = runway.totals;
    body = (
      <>
        <dl className="rw-strip">
          <div><dt><Hint term="exposure">Total exposure</Hint></dt><dd>{usd(t.exposureUsd)}</dd></div>
          <div><dt>Hedged</dt><dd>{Math.round(t.hedgedPct)}%<Bar pct={t.hedgedPct} label="Share of total exposure hedged" /></dd></div>
          <div><dt>Spent on hedges</dt><dd>{usd(t.spentUsd)}</dd></div>
          <div><dt>Paid out</dt><dd>{t.paidOutUsd === null ? '—' : usd(t.paidOutUsd)}</dd></div>
        </dl>
        {runway.exposures.length
          ? <ul className="rw-list">{runway.exposures.map((e) => <ExposureRow key={e.id} e={e} />)}</ul>
          : <p className="term-note">The profile has no exposures.</p>}
        <p className="term-dim rw-foot">
          A hedge only covers price moves inside its market&apos;s <Hint term="band">band</Hint>. Hover <Hint term="coverage">coverage</Hint>, <Hint term="hedgeRatio">hedge ratio</Hint> or <Hint term="scenario">simulation</Hint> for details.
        </p>
      </>
    );
  }
  return (
    <Card id="term-runway-h" title={<Hint term="runway">Runway</Hint>} className="term-card--runs">
      <p className="term-note rw-lede">Is this agent protected, and did the hedge help?</p>
      {body}
    </Card>
  );
}
