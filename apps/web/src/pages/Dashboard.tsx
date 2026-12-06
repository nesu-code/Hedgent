import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import AppShell from '../components/app/AppShell';
import { TestnetBanner } from '../components/app/HowItWorks';
import AgentTimeline from '../components/console/AgentTimeline';
import BudgetPanel, { BudgetExposures } from '../components/console/BudgetPanel';
import HedgeRunsCard from '../components/console/HedgeRunsCard';
import IndexCard from '../components/console/IndexCard';
import LedgerCard from '../components/console/LedgerCard';
import MarketCard from '../components/console/MarketCard';
import OverviewBand from '../components/console/OverviewBand';
import PositionPreview from '../components/console/PositionPreview';
import SettlementCard from '../components/console/SettlementCard';
import UseWithAgent from '../components/agent/UseWithAgent';
import UseWithAgents from '../components/console/UseWithAgents';
import { Hint } from '../components/ui/Hint';
import { useProofs } from '../hooks/useProofs';
import { useResource } from '../hooks/useResource';
import type { Books, Evidence, IndexHistory, IndexPoint, IndexSnapshot, Market, Proof, Runway } from '../lib/api';
import { priceOf } from '../lib/price';
import { buildEvents, totalsOf } from '../lib/timeline';
import './dashboard.css';
import './console.css';

const CLOCK_TICK_MS = 30_000;
const NO_POINTS: IndexPoint[] = [];

function useNowSeconds(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const seriesUrl = (base: string, seriesId: string | undefined) => (seriesId ? `${base}/${encodeURIComponent(seriesId)}` : null);

export default function Dashboard() {
  const [revision, setRevision] = useState(0);
  const [auditOpen, setAuditOpen] = useState(false);
  const now = useNowSeconds();
  const { hash } = useLocation();

  const index = useResource<IndexSnapshot>('/v1/index', revision);
  const seriesId = index.data?.seriesId;
  const evidence = useResource<Evidence>(
    auditOpen && index.data ? `/v1/index/evidence/${encodeURIComponent(index.data.evidenceHash)}` : null,
    revision,
  );
  const history = useResource<IndexHistory>(auditOpen ? seriesUrl('/v1/index/history', seriesId) : null, revision);
  const books = useResource<Books>('/v1/books', revision);
  const markets = useResource<{ markets: Market[] }>('/v1/markets', revision);
  const runway = useResource<Runway>('/v1/runway', revision);

  // The agent may hedge a different series than the headline index, so read the proof of every series it touches.
  const seriesIds = useMemo(() => {
    if (index.status === 'loading' || runway.status === 'loading') return null;
    const ids = new Set<string>();
    if (seriesId) ids.add(seriesId);
    runway.data?.exposures.forEach((e) => e.market && ids.add(e.market.seriesId));
    return [...ids];
  }, [index.status, runway.status, seriesId, runway.data]);
  const { proofs, status: proofStatus } = useProofs(seriesIds, revision);

  const marketList = markets.data?.markets;
  const events = useMemo(() => buildEvents(proofs, marketList ?? []), [proofs, marketList]);
  const totals = useMemo(() => totalsOf(proofs), [proofs]);
  const headProof = proofs.find((p) => p.seriesId === seriesId);
  const allRuns = useMemo(() => events.length ? proofs.flatMap((p) => p.hedgeRuns) : [], [events.length, proofs]);
  const mergedProof: Proof | undefined = headProof && { ...headProof, hedgeRuns: allRuns };

  const manifest = index.data?.manifest ?? null;
  const seriesMarket = marketList?.find((m) => m.seriesId === seriesId);
  const price = seriesMarket ? priceOf(seriesMarket) : null;
  const quoteMarket = marketList?.find((m) => m.status === 'open')?.address ?? null;
  const retry = () => setRevision((v) => v + 1);

  const loading = proofStatus === 'loading' || seriesIds === null;
  const failed = proofStatus === 'error' || (index.status === 'error' && markets.status === 'error' && runway.status === 'error');

  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [hash]);

  return (
    <div className="px">
      <AppShell active="/console" markets={marketList} />
      <TestnetBanner />
      <main className="term gut max cs">
        <div className="term-bar">
          <h1>Agent console</h1>
          <div className="term-topbar-right">
            <a className="term-link" href="#use-with-agents">Use it with your agent ↓</a>
            <button type="button" className="t-btn sm" onClick={retry}>Refresh</button>
          </div>
        </div>

        <OverviewBand totals={totals} loading={loading} failed={failed} />
        <AgentTimeline events={events} loading={loading} failed={failed} />
        <BudgetPanel runway={runway.data} status={runway.status} onRetry={retry} />
        <div id="use-with-agents">
          <UseWithAgent />
          <details className="cs-audit">
            <summary>Manual setup (MCP, HTTP, TypeScript)</summary>
            <UseWithAgents apiBase={window.location.origin} marketAddress={quoteMarket} />
          </details>
        </div>

        <details className="cs-audit" onToggle={(e) => setAuditOpen(e.currentTarget.open)}>
          <summary>Details for auditors</summary>
          {auditOpen && (
            <div className="term-grid">
              <IndexCard
                index={index.data}
                status={index.status}
                evidence={evidence.data}
                history={history.data?.points ?? NO_POINTS}
                hcsTopicUrl={headProof?.index.hcsTopicUrl ?? null}
                price={price}
              />
              <div className="term-sidecol">
                <MarketCard manifest={manifest} status={index.status} now={now} price={price} />
                <SettlementCard settlement={headProof?.settlement} manifest={manifest} hasSeries={!!seriesId} now={now} />
                <PositionPreview seriesId={seriesId} />
              </div>
              <HedgeRunsCard proof={mergedProof} proofStatus={proofStatus} indexStatus={index.status} hasSeries={!!seriesId} />
              <LedgerCard books={books.data} status={books.status} />
              <BudgetExposures runway={runway.data} />
            </div>
          )}
        </details>
        <p className="cs-dim cs-foot"><Hint term="testnet">Test network only</Hint>.</p>
      </main>
    </div>
  );
}
