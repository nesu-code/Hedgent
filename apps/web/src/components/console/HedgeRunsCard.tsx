import type { Proof } from '../../lib/api';
import type { ResourceStatus } from '../../hooks/useResource';
import AgentRuns from './AgentRuns';
import HedgeRunItem from './HedgeRunItem';
import { Hint } from '../ui/Hint';
import { Card, CardState, Skeleton } from './primitives';

export default function HedgeRunsCard({ proof, proofStatus, indexStatus, hasSeries }: {
  proof: Proof | undefined;
  proofStatus: ResourceStatus;
  indexStatus: ResourceStatus;
  hasSeries: boolean;
}) {
  const runs = proof?.hedgeRuns ?? [];
  const aside = proof && <span className="term-dim">{runs.length} run{runs.length === 1 ? '' : 's'}</span>;

  let body;
  if (!hasSeries) body = <CardState status={indexStatus} empty="No benchmark series yet." />;
  else if (proofStatus === 'loading') body = <Skeleton lines={4} />;
  else if (runs.length) body = (
    <>
      <AgentRuns runs={runs} />
      <h3 className="term-sub"><Hint term="proofChain">Proof chain</Hint> per run</h3>
      <div className="term-runs">{runs.map((run) => <HedgeRunItem key={run.jobId} run={run} />)}</div>
    </>
  );
  else body = <CardState status={proofStatus} empty="No agent runs recorded for this benchmark." />;

  return <Card id="term-runs-h" title={<>Agents · <Hint term="hedgeRun">hedge runs</Hint></>} className="term-card--runs" aside={aside}>{body}</Card>;
}
