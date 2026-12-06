import { useMemo, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import UseWithAgent from '../components/agent/UseWithAgent';
import MarketCard from '../components/markets/MarketCard';
import MarketsFrame from '../components/markets/MarketsFrame';
import SettledTable from '../components/markets/SettledTable';
import { useNow, useRevision } from '../hooks/useClock';
import { useResource } from '../hooks/useResource';
import type { Market } from '../lib/api';
import { sortMarkets, type MarketSort } from '../lib/market';

const REFRESH_MS = 15_000;
type Filter = 'all' | 'open' | 'settled';
const FILTERS: [Filter, string][] = [['all', 'All'], ['open', 'Open'], ['settled', 'Settled']];

function MarketsList() {
  const now = useNow();
  const [revision, refetch] = useRevision(REFRESH_MS);
  const markets = useResource<{ markets: Market[] }>('/v1/markets', revision);
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<MarketSort>('ending');

  const all = markets.data?.markets;
  const open = useMemo(() => sortMarkets((all ?? []).filter((m) => m.status === 'open'), sort), [all, sort]);
  const ended = useMemo(() => sortMarkets((all ?? []).filter((m) => m.status !== 'open'), 'ending'), [all]);
  const counts = { all: open.length + ended.length, open: open.length, settled: ended.length };
  const showOpen = filter !== 'settled';
  const showEnded = filter !== 'open';

  return (
    <MarketsFrame markets={all} revision={revision}>
      <div className="mk-head">
        <h1>Markets</h1>
      </div>
      <UseWithAgent marketAddress={open[0]?.address ?? null} className="mk-agent" />

      {markets.status === 'error' ? (
        <section className="t-frame empty err" style={{ padding: '72px 20px' }}>
          <b>Could not reach the Hedgent API</b>
          <span>Check that the server is running, then retry.</span>
          <button type="button" className="t-btn acc" onClick={refetch}>Retry</button>
        </section>
      ) : markets.status === 'loading' && !all ? (
        <div className="mk-cards" aria-label="Loading markets">
          {[0, 1, 2].map((i) => <div key={i} className="t-frame" style={{ height: 330 }}><span className="skel block" /></div>)}
        </div>
      ) : counts.all === 0 ? (
        <section className="t-frame empty" style={{ padding: '72px 20px' }}>
          <b>No markets listed yet</b>
          <span>Markets appear here once the operator lists one.</span>
        </section>
      ) : (
        <>
          <div className="mk-bar">
            <div className="mk-tabs" role="group" aria-label="Filter markets">
              {FILTERS.map(([f, label]) => (
                <button key={f} type="button" aria-pressed={filter === f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
                  {label} <span className="muted">{counts[f]}</span>
                </button>
              ))}
            </div>
            <div className="mk-sort" role="group" aria-label="Sort open markets">
              <span className="muted">Sort open markets</span>
              <div className="mk-tabs">
                <button type="button" aria-pressed={sort === 'ending'} className={sort === 'ending' ? 'on' : ''} onClick={() => setSort('ending')}>Ending soon</button>
                <button type="button" aria-pressed={sort === 'latest'} className={sort === 'latest' ? 'on' : ''} onClick={() => setSort('latest')}>Ending last</button>
              </div>
            </div>
          </div>

          {showOpen && (
            <section aria-label="Open markets">
              {filter === 'all' && <h2 className="mk-sec">Open <span className="muted">{open.length}</span></h2>}
              {open.length === 0 ? <p className="t-frame empty">No open markets right now.</p> : (
                <div className="mk-cards">
                  {open.map((m) => <MarketCard key={m.address} market={m} now={now} revision={revision} />)}
                </div>
              )}
            </section>
          )}
          {showEnded && (
            <section aria-label="Settled markets">
              {filter === 'all' && <h2 className="mk-sec">Settled <span className="muted">{ended.length}</span></h2>}
              {ended.length === 0 ? <p className="t-frame empty">No settled markets yet.</p> : <SettledTable markets={ended} />}
            </section>
          )}
        </>
      )}
    </MarketsFrame>
  );
}

/** /markets?market=<address> is the old master-detail link: send it to the trade screen. */
export default function Markets() {
  const [params] = useSearchParams();
  const legacy = params.get('market');
  if (legacy) return <Navigate to={`/app?market=${legacy}`} replace />;
  return <MarketsList />;
}
