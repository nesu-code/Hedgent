import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import AppShell from '../components/app/AppShell';
import { TestnetBanner } from '../components/app/HowItWorks';
import { ToastProvider } from '../components/app/Toasts';
import BottomTabs from '../components/trade/BottomTabs';
import MarketChart from '../components/trade/MarketChart';
import MarketHeader from '../components/trade/MarketHeader';
import OrderPanel from '../components/trade/OrderPanel';
import WalletButton from '../components/trade/WalletButton';
import { useResource } from '../hooks/useResource';
import { useWallet } from '../hooks/useWallet';
import type { IndexHistory, IndexPoint, Market, Positions, Trade } from '../lib/api';
import './dashboard.css';
import './trade.css';

const REFRESH_MS = 15_000;
const NO_POINTS: IndexPoint[] = [];
const NO_TRADES: Trade[] = [];

function useNow(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function useRevision(ms: number): [number, () => void] {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setRevision((v) => v + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
  return [revision, () => setRevision((v) => v + 1)];
}

/** Open markets first (soonest expiry), then the rest, newest first. */
function ordered(markets: Market[]): Market[] {
  const open = markets.filter((m) => m.status === 'open').sort((a, b) => a.expiry - b.expiry);
  return [...open, ...markets.filter((m) => m.status !== 'open')];
}

function TradeApp() {
  const wallet = useWallet();
  const now = useNow();
  const [revision, refresh] = useRevision(REFRESH_MS);

  const markets = useResource<{ markets: Market[] }>('/v1/markets', revision);
  const positions = useResource<Positions>(wallet.account ? `/v1/positions/${wallet.account}` : null, revision);
  const list = useMemo(() => ordered(markets.data?.markets ?? []), [markets.data]);

  const [params] = useSearchParams();
  const [selected, setSelected] = useState<string | null>(params.get('market'));
  const market = list.find((m) => m.address === selected) ?? list[0];
  const history = useResource<IndexHistory>(market ? `/v1/index/history/${encodeURIComponent(market.seriesId)}` : null, revision);
  const trades = useResource<{ trades: Trade[] }>(market ? `/v1/markets/${market.address}/trades` : null, revision);
  const position = positions.data?.positions.find((p) => p.market === market?.address);

  return (
    <div className="px">
      <AppShell active="/app" markets={markets.data?.markets} right={<WalletButton wallet={wallet} usdcMicros={positions.data?.usdcMicros} loading={positions.status === 'loading'} />} />
      <TestnetBanner />
      {wallet.error && <p role="alert" className="banner gut">{wallet.error}</p>}

      {!market ? (
        <main className="gut max page">
          {markets.status === 'loading' ? (
            <>
              <div className="t-frame" style={{ height: 76 }}><span className="skel block" aria-label="Loading markets" /></div>
              <div className="perps">
                <div className="t-frame chart-box"><span className="skel block" /></div>
                <div className="t-frame" style={{ height: 520 }}><span className="skel block" /></div>
              </div>
            </>
          ) : (
            <section className={`t-frame empty${markets.status === 'error' ? ' err' : ''}`} style={{ padding: '72px 20px' }}>
              <b>{markets.status === 'error' ? 'Could not reach the Hedgent API' : 'No markets listed yet'}</b>
              <span>{markets.status === 'error' ? 'Check that the server is running, then retry.' : 'Markets appear here once the operator lists one.'}</span>
              <button type="button" className="t-btn acc" onClick={refresh}>Retry</button>
            </section>
          )}
        </main>
      ) : (
        <main className="gut max page">
          <MarketHeader markets={list} market={market} onSelect={setSelected} now={now} />
          <div className="perps">
            <div className="col">
              <MarketChart market={market} history={history.data?.points ?? NO_POINTS} trades={trades.data?.trades ?? NO_TRADES} now={now} loading={history.status === 'loading'} />
              <BottomTabs
                market={market}
                markets={list}
                positions={positions.data}
                trades={trades.data?.trades ?? NO_TRADES}
                tradesLoading={trades.status === 'loading'}
                positionsLoading={positions.status === 'loading'}
                connected={!!wallet.account}
                onSelect={setSelected}
                now={now}
              />
            </div>
            <OrderPanel market={market} wallet={wallet} position={position} usdcMicros={positions.data?.usdcMicros} onDone={refresh} />
          </div>
        </main>
      )}
    </div>
  );
}

export default function Trade() {
  return <ToastProvider><TradeApp /></ToastProvider>;
}
