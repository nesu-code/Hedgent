import { useMemo } from 'react';
import type { HedgeRun, IndexHistory, Market, Proof } from '../../lib/api';
import { useRevision } from '../../hooks/useClock';
import { useResource, type ResourceStatus } from '../../hooks/useResource';
import { priceOf } from '../../lib/price';

const REFRESH_MS = 30_000;
const MAX_TABS = 4;

export interface LandingData {
  /** Open markets that have a real price, one tab each. */
  markets: Market[];
  marketsStatus: ResourceStatus;
  /** Series whose agent runs and readings feed the strip and the proof bar. */
  agentSeries: string | undefined;
  runs: HedgeRun[];
  runsStatus: ResourceStatus;
  readings: number | undefined;
  fills: number;
}

/** Everything the landing page shows live, from the same read-only API the app uses. */
export function useLandingData(): LandingData {
  const [revision] = useRevision(REFRESH_MS);
  const all = useResource<{ markets: Market[] }>('/v1/markets', revision);

  const markets = useMemo(
    () => (all.data?.markets ?? []).filter((m) => m.status === 'open' && priceOf(m)?.current != null).slice(0, MAX_TABS),
    [all.data]
  );

  const agentSeries = useMemo(() => {
    const gpu = (all.data?.markets ?? []).filter((m) => m.underlying?.kind === 'gpu');
    return (gpu.find((m) => m.status === 'open') ?? gpu[0])?.seriesId;
  }, [all.data]);

  const proof = useResource<Proof>(agentSeries ? `/v1/proof/${encodeURIComponent(agentSeries)}` : null, revision);
  const history = useResource<IndexHistory>(agentSeries ? `/v1/index/history/${encodeURIComponent(agentSeries)}` : null, revision);

  const runs = proof.data?.hedgeRuns ?? [];
  return {
    markets,
    marketsStatus: all.status,
    agentSeries,
    runs,
    runsStatus: agentSeries ? proof.status : all.status,
    readings: history.data?.points.length,
    fills: runs.filter((r) => r.fill).length,
  };
}
