import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import HowItWorks from '../components/trade/HowItWorks';
import MarketList from '../components/trade/MarketList';
import PositionsCard from '../components/trade/PositionsCard';
import TradePanel from '../components/trade/TradePanel';
import WalletBar from '../components/trade/WalletBar';
import { Card, CardState } from '../components/console/primitives';
import { useResource } from '../hooks/useResource';
import { useWallet } from '../hooks/useWallet';
import type { Market, Positions } from '../lib/api';
import './dashboard.css';

const REFRESH_MS = 15_000;

function useTicker(ms: number) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export default function Trade() {
  const wallet = useWallet();
  const now = useTicker(1000);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setRevision((v) => v + 1), REFRESH_MS);
    return () => clearInterval(t);
  }, []);

  const markets = useResource<{ markets: Market[] }>('/v1/markets', revision);
  const positions = useResource<Positions>(wallet.account ? `/v1/positions/${wallet.account}` : null, revision);
  const list = markets.data?.markets ?? [];

  const [selected, setSelected] = useState<string | null>(null);
  const market = useMemo(
    () => list.find((m) => m.address === selected) ?? list.find((m) => m.status === 'open') ?? list[0],
    [list, selected],
  );
  const position = positions.data?.positions.find((p) => p.market === market?.address);

  return (
    <main className="term">
      <header className="term-topbar">
        <Link to="/" className="term-logo">Hedgent</Link>
        <span className="term-topbar-label">Trade AI cost risk</span>
        <div className="term-topbar-right">
          <Link to="/console" className="term-link">Agent proof console</Link>
          <span className="term-badge term-badge--net">Hedera testnet</span>
        </div>
      </header>

      <WalletBar wallet={wallet} usdcMicros={positions.data?.usdcMicros} />
      <HowItWorks />

      <div className="term-grid">
        <Card id="trade-markets-h" title="Markets" aside={<span className="term-dim">{list.length} listed</span>}>
          {list.length
            ? <MarketList markets={list} selected={market?.address ?? null} onSelect={setSelected} now={now} />
            : <CardState status={markets.status} empty="No markets listed yet." />}
        </Card>
        <div className="term-sidecol">
          {market
            ? <TradePanel market={market} wallet={wallet} position={position} now={now} onDone={() => setRevision((v) => v + 1)} />
            : <Card id="trade-panel-h" title="Trade"><p className="term-note">Select a market.</p></Card>}
        </div>
        <PositionsCard positions={positions.data} connected={!!wallet.account} />
      </div>
    </main>
  );
}
