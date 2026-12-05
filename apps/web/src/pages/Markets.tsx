import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AppShell from '../components/app/AppShell';
import { TestnetBanner } from '../components/app/HowItWorks';
import { ToastProvider } from '../components/app/Toasts';
import MarketChart from '../components/trade/MarketChart';
import { STATUS } from '../components/trade/MarketHeader';
import WalletButton from '../components/trade/WalletButton';
import { Hint } from '../components/ui/Hint';
import { useResource } from '../hooks/useResource';
import { useWallet } from '../hooks/useWallet';
import type { IndexHistory, IndexPoint, Market, Positions, Trade } from '../lib/api';
import { formatDuration, formatUtc } from '../lib/format';
import { marketBlurb } from '../lib/glossary';
import { band, claimPrice, indexValue, marketName, marketTicker, usd } from '../lib/market';
import './dashboard.css';
import './trade.css';
import './markets.css';

const REFRESH_MS = 15_000;
const NO_POINTS: IndexPoint[] = [];
const NO_TRADES: Trade[] = [];
type Filter = 'all' | 'open' | 'settled';

function useNow(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Open markets first (soonest expiry), then the rest, newest expiry first. */
function ordered(markets: Market[]): Market[] {
  const open = markets.filter((m) => m.status === 'open').sort((a, b) => a.expiry - b.expiry);
  const rest = markets.filter((m) => m.status !== 'open').sort((a, b) => b.expiry - a.expiry);
  return [...open, ...rest];
}

function Row({ m, active, now, onPick }: { m: Market; active: boolean; now: number; onPick: () => void }) {
  const idx = indexValue(m);
  const s = STATUS[m.status];
  const long = claimPrice(m, 'LONG');
  return (
    <button type="button" className={`mk-row${active ? ' on' : ''}`} aria-pressed={active} onClick={onPick}>
      <span className="mk-top">
        <span><b>{marketTicker(m)}</b> <small className="muted">{m.seriesId}</small></span>
        <span className={`chip ${s.tone}`}>{s.label}</span>
      </span>
      <span className="mk-blurb muted">{marketBlurb(m.underlying)}</span>
      <span className="mk-meta num">
        <span>Index {idx === null ? '—' : idx.toFixed(2)}</span>
        <span>LONG {long === null ? '—' : usd(long, 2)}</span>
        <span>{m.status === 'open' ? `Ends in ${formatDuration(m.expiry - now)}` : formatUtc(m.expiry)}</span>
      </span>
    </button>
  );
}

function MarketsApp() {
  const wallet = useWallet();
  const now = useNow();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setRevision((v) => v + 1), REFRESH_MS);
    return () => clearInterval(t);
  }, []);

  const markets = useResource<{ markets: Market[] }>('/v1/markets', revision);
  const positions = useResource<Positions>(wallet.account ? `/v1/positions/${wallet.account}` : null, revision);
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>('all');

  const all = useMemo(() => ordered(markets.data?.markets ?? []), [markets.data]);
  const list = all.filter((m) => filter === 'all' || (filter === 'open' ? m.status === 'open' : m.status !== 'open'));
  const wanted = params.get('market');
  const market = all.find((m) => m.address === wanted) ?? list[0] ?? all[0];
  const history = useResource<IndexHistory>(market ? `/v1/index/history/${encodeURIComponent(market.seriesId)}` : null, revision);
  const trades = useResource<{ trades: Trade[] }>(market ? `/v1/markets/${market.address}/trades` : null, revision);
  const counts = { all: all.length, open: all.filter((m) => m.status === 'open').length, settled: all.filter((m) => m.status !== 'open').length };

  return (
    <div className="px">
      <AppShell active="/markets" markets={markets.data?.markets} right={<WalletButton wallet={wallet} usdcMicros={positions.data?.usdcMicros} loading={positions.status === 'loading'} />} />
      <TestnetBanner />
      <main className="gut max page">
        <div className="mk-head">
          <h1>Markets</h1>
          <p className="muted">Pick a market to see its price history. Each one tracks a real-world number and pays out at expiry.</p>
        </div>

        {markets.status === 'error' ? (
          <section className="t-frame empty err" style={{ padding: '72px 20px' }}>
            <b>Could not reach the Hedgent API</b>
            <span>Check that the server is running, then retry.</span>
            <button type="button" className="t-btn acc" onClick={() => setRevision((v) => v + 1)}>Retry</button>
          </section>
        ) : markets.status === 'loading' && !markets.data ? (
          <div className="mk-grid">
            <div className="t-frame" style={{ height: 420 }}><span className="skel block" aria-label="Loading markets" /></div>
            <div className="t-frame" style={{ height: 420 }}><span className="skel block" /></div>
          </div>
        ) : !market ? (
          <section className="t-frame empty" style={{ padding: '72px 20px' }}>
            <b>No markets listed yet</b>
            <span>Markets appear here once the operator lists one.</span>
          </section>
        ) : (
          <div className="mk-grid">
            <aside className="t-frame mk-list" aria-label="All markets">
              <div className="mk-tabs" role="tablist" aria-label="Filter markets">
                {(['all', 'open', 'settled'] as const).map((f) => (
                  <button key={f} type="button" role="tab" aria-selected={filter === f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
                    {f === 'all' ? 'All' : f === 'open' ? 'Open' : 'Settled'} <span className="muted">{counts[f]}</span>
                  </button>
                ))}
              </div>
              {list.length === 0 ? <p className="muted mk-none">No {filter} markets.</p> : list.map((m) => (
                <Row key={m.address} m={m} active={m.address === market.address} now={now} onPick={() => setParams({ market: m.address }, { replace: true })} />
              ))}
            </aside>

            <section className="col" aria-label={`${marketTicker(market)} details`}>
              <div className="t-frame mk-detail">
                <div className="mk-detail-top">
                  <div>
                    <h2>{marketTicker(market)} <span className="muted">· {marketName(market)}</span></h2>
                    <p className="muted">{marketBlurb(market.underlying)}</p>
                  </div>
                  <div className="mk-actions">
                    <Link className="t-btn acc" to={`/app?market=${market.address}`}>{market.status === 'open' ? 'Trade this market' : 'Open in trade view'}</Link>
                    <a className="t-btn" href={market.hashscanUrl} target="_blank" rel="noreferrer">Contract ↗</a>
                  </div>
                </div>
                <dl className="mk-stats">
                  <div><dt><Hint term="index">Index</Hint></dt><dd className="num">{indexValue(market) === null ? '—' : indexValue(market)!.toFixed(2)}</dd></div>
                  <div><dt><Hint term="band">Payout range</Hint></dt><dd className="num">{band(market).lower} – {band(market).upper}</dd></div>
                  <div><dt><Hint term="expiry">{market.status === 'open' ? 'Ends in' : 'Ended'}</Hint></dt><dd className="num">{market.status === 'open' ? formatDuration(market.expiry - now) : formatUtc(market.expiry)}</dd></div>
                  <div><dt><Hint term="fairValue">Fair LONG / SHORT</Hint></dt><dd className="num">{claimPrice(market, 'LONG') === null ? '—' : `${usd(claimPrice(market, 'LONG') ?? 0, 3)} / ${usd(claimPrice(market, 'SHORT') ?? 0, 3)}`}</dd></div>
                  {market.payouts && <div><dt>Paid out</dt><dd className="num">LONG {usd(Number(market.payouts.longMicros) / 1e6, 3)} · SHORT {usd(Number(market.payouts.shortMicros) / 1e6, 3)}</dd></div>}
                </dl>
              </div>
              <MarketChart market={market} history={history.data?.points ?? NO_POINTS} trades={trades.data?.trades ?? NO_TRADES} now={now} loading={history.status === 'loading'} />
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

export default function Markets() {
  return <ToastProvider><MarketsApp /></ToastProvider>;
}
