import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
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

export default function Trade() {
  const wallet = useWallet();
  const now = useNow();
  const [revision, refresh] = useRevision(REFRESH_MS);

  const markets = useResource<{ markets: Market[] }>('/v1/markets', revision);
  const positions = useResource<Positions>(wallet.account ? `/v1/positions/${wallet.account}` : null, revision);
  const list = useMemo(() => ordered(markets.data?.markets ?? []), [markets.data]);

  const [selected, setSelected] = useState<string | null>(null);
  const market = list.find((m) => m.address === selected) ?? list[0];
  const history = useResource<IndexHistory>(market ? `/v1/index/history/${encodeURIComponent(market.seriesId)}` : null, revision);
  const trades = useResource<{ trades: Trade[] }>(market ? `/v1/markets/${market.address}/trades` : null, revision);
  const position = positions.data?.positions.find((p) => p.market === market?.address);

  return (
    <div className="px">
      <header className="px-top">
        <Link to="/" className="px-logo">Hedgent</Link>
        <nav className="px-nav" aria-label="App">
          <Link to="/app" className="is-active">Trade</Link>
          <Link to="/console">Agent proof</Link>
          <a href="https://github.com/nesu-code/Hedgent/blob/main/docs/API.md" target="_blank" rel="noreferrer">API</a>
        </nav>
        <span className="px-net">Hedera testnet</span>
        <WalletButton wallet={wallet} usdcMicros={positions.data?.usdcMicros} />
      </header>
      {wallet.error && <p role="alert" className="px-banner">{wallet.error}</p>}

      {!market ? (
        <main className="px-empty px-loading">{markets.status === 'loading' ? 'Loading markets…' : markets.status === 'error' ? 'Could not reach the Hedgent API.' : 'No markets listed yet.'}</main>
      ) : (
        <main className="px-main">
          <MarketHeader markets={list} market={market} onSelect={setSelected} now={now} />
          <section className="px-chart" aria-label="Price chart">
            <MarketChart market={market} history={history.data?.points ?? NO_POINTS} trades={trades.data?.trades ?? NO_TRADES} now={now} />
          </section>
          <OrderPanel market={market} wallet={wallet} position={position} usdcMicros={positions.data?.usdcMicros} onDone={refresh} />
          <BottomTabs
            market={market}
            markets={list}
            positions={positions.data}
            trades={trades.data?.trades ?? NO_TRADES}
            connected={!!wallet.account}
            onSelect={setSelected}
            now={now}
          />
        </main>
      )}
    </div>
  );
}
