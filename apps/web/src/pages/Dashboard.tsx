import { useEffect, useState } from 'react';
import { Hint } from '../components/ui/Hint';
import AppShell from '../components/app/AppShell';
import { TestnetBanner } from '../components/app/HowItWorks';
import HedgeRunsCard from '../components/console/HedgeRunsCard';
import IndexCard from '../components/console/IndexCard';
import LedgerCard from '../components/console/LedgerCard';
import MarketCard from '../components/console/MarketCard';
import PositionPreview from '../components/console/PositionPreview';
import RunwayPanel from '../components/console/RunwayPanel';
import SettlementCard from '../components/console/SettlementCard';
import { useResource } from '../hooks/useResource';
import type { Books, Evidence, IndexHistory, IndexPoint, IndexSnapshot, Market, Proof, Runway } from '../lib/api';
import { priceOf } from '../lib/price';
import './dashboard.css';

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
  const now = useNowSeconds();

  const index = useResource<IndexSnapshot>('/v1/index', revision);
  const seriesId = index.data?.seriesId;
  const evidence = useResource<Evidence>(
    index.data ? `/v1/index/evidence/${encodeURIComponent(index.data.evidenceHash)}` : null,
    revision,
  );
  const history = useResource<IndexHistory>(seriesUrl('/v1/index/history', seriesId), revision);
  const proof = useResource<Proof>(seriesUrl('/v1/proof', seriesId), revision);
  const books = useResource<Books>('/v1/books', revision);
  const markets = useResource<{ markets: Market[] }>('/v1/markets', revision);
  const runway = useResource<Runway>('/v1/runway', revision);
  const manifest = index.data?.manifest ?? null;
  const seriesMarket = markets.data?.markets.find((m) => m.seriesId === seriesId);
  const price = seriesMarket ? priceOf(seriesMarket) : null;

  return (
    <div className="px">
      <AppShell active="/console" markets={markets.data?.markets} />
      <TestnetBanner />
      <main className="term gut max">
      <div className="term-bar">
        <h1>Agent proof console</h1>
        <div className="term-topbar-right">
          {seriesId && <span className="chip acc">{seriesId} · <Hint term={index.data?.mode === 'live' ? 'live' : 'replay'}>{index.data?.mode === 'live' ? 'LIVE' : 'REPLAY'}</Hint></span>}
          <button type="button" className="t-btn sm" onClick={() => setRevision((v) => v + 1)}>Refresh</button>
        </div>
      </div>
      <p className="term-note">What the AI agent paid for, decided and bought, each with a link to its record on Hedera so you can check it.</p>

      <div className="term-grid">
        <div className="term-wide"><RunwayPanel runway={runway.data} status={runway.status} onRetry={() => setRevision((v) => v + 1)} /></div>
        <IndexCard
          index={index.data}
          status={index.status}
          evidence={evidence.data}
          history={history.data?.points ?? NO_POINTS}
          hcsTopicUrl={proof.data?.index.hcsTopicUrl ?? null}
          price={price}
        />
        <div className="term-sidecol">
          <MarketCard manifest={manifest} status={index.status} now={now} price={price} />
          <SettlementCard settlement={proof.data?.settlement} manifest={manifest} hasSeries={!!seriesId} now={now} />
          <PositionPreview seriesId={seriesId} />
        </div>
        <HedgeRunsCard proof={proof.data} proofStatus={proof.status} indexStatus={index.status} hasSeries={!!seriesId} />
        <LedgerCard books={books.data} status={books.status} />
      </div>
      </main>
    </div>
  );
}
