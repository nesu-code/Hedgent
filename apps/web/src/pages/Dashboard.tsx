import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import HedgeRunsCard from '../components/console/HedgeRunsCard';
import IndexCard from '../components/console/IndexCard';
import LedgerCard from '../components/console/LedgerCard';
import MarketCard from '../components/console/MarketCard';
import PositionPreview from '../components/console/PositionPreview';
import SettlementCard from '../components/console/SettlementCard';
import { useResource } from '../hooks/useResource';
import type { Books, Evidence, IndexHistory, IndexPoint, IndexSnapshot, Proof } from '../lib/api';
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
  const manifest = index.data?.manifest ?? null;

  return (
    <main className="term">
      <header className="term-topbar">
        <Link to="/" className="term-logo">Hedgent</Link>
        <span className="term-topbar-label">Market console</span>
        <div className="term-topbar-right">
          {seriesId && <span className="term-badge">{seriesId} · {index.data?.mode === 'live' ? 'LIVE' : 'REPLAY'}</span>}
          <span className="term-badge term-badge--net">Hedera testnet</span>
          <button type="button" className="term-btn" onClick={() => setRevision((v) => v + 1)}>Refresh</button>
        </div>
      </header>

      <div className="term-grid">
        <IndexCard
          index={index.data}
          status={index.status}
          evidence={evidence.data}
          history={history.data?.points ?? NO_POINTS}
          hcsTopicUrl={proof.data?.index.hcsTopicUrl ?? null}
        />
        <div className="term-sidecol">
          <MarketCard manifest={manifest} status={index.status} now={now} />
          <SettlementCard settlement={proof.data?.settlement} manifest={manifest} hasSeries={!!seriesId} now={now} />
          <PositionPreview seriesId={seriesId} />
        </div>
        <HedgeRunsCard proof={proof.data} proofStatus={proof.status} indexStatus={index.status} hasSeries={!!seriesId} />
        <LedgerCard books={books.data} status={books.status} />
      </div>
    </main>
  );
}
