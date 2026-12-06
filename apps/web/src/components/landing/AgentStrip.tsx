import { Link } from 'react-router-dom';
import type { HedgeRun } from '../../lib/api';
import type { ResourceStatus } from '../../hooks/useResource';
import { formatUtc } from '../../lib/format';
import { SIDE_CHIP } from '../../lib/sides';

const ROWS = 3;

function when(run: HedgeRun): string {
  const ts = Number(run.payment?.consensusTimestamp);
  return Number.isFinite(ts) && ts > 0 ? `${formatUtc(ts).slice(5, 16)} UTC` : '';
}

function Row({ run }: { run: HedgeRun }) {
  const side = run.decision?.side;
  const label = side === 'LONG' || side === 'SHORT' ? SIDE_CHIP[side] : 'HOLD';
  const proof = run.decision?.hcsTopicUrl ?? run.fill?.hashscanUrl ?? run.payment?.hashscanUrl ?? null;
  return (
    <li className="lp-run">
      <span className="lp-run-time num">{when(run)}</span>
      <span className={`lp-run-side${label === 'Rises' ? ' up' : label === 'Falls' ? ' down' : ''}`}>{label}</span>
      <span className="lp-run-why">{run.decision?.reason ?? 'No decision recorded'}</span>
      {proof && <a className="lp-run-proof" href={proof} target="_blank" rel="noopener noreferrer">Proof<span className="sr-only"> (opens in a new tab)</span> ↗</a>}
    </li>
  );
}

export default function AgentStrip({ runs, status }: { runs: HedgeRun[]; status: ResourceStatus }) {
  const latest = runs.slice(-ROWS).reverse();
  return (
    <section className="lp-section" aria-labelledby="lp-agent">
      <h2 id="lp-agent" className="lp-h2">An AI agent protects a GPU bill. Every decision is on Hedera.</h2>
      {latest.length > 0 ? (
        <ul className="lp-runs">{latest.map((r) => <Row key={r.jobId} run={r} />)}</ul>
      ) : status === 'loading' ? (
        <div className="lp-runs" aria-hidden="true">{[0, 1, 2].map((i) => <div key={i} className="lp-skel lp-skel--row" />)}</div>
      ) : (
        <p className="lp-quiet">Decisions show up here as the agent runs.</p>
      )}
      <Link className="lp-link" to="/console">Open the console →</Link>
    </section>
  );
}
