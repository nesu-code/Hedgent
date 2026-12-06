import { Link } from 'react-router-dom';
import type { LandingData } from './useLandingData';
import LiveCard from './LiveCard';

export default function Hero({ data }: { data: LandingData }) {
  return (
    <main className="lp-hero">
      <div className="lp-hero-copy">
        <p className="lp-tag">Hedera testnet · test tokens, no real money</p>
        <h1>Protect yourself from a price move.</h1>
        <p className="lp-sub">You pay a small amount up front, you cannot be liquidated, and your AI agent can do it for you.</p>
        <div className="lp-ctas">
          <Link className="lp-btn lp-btn--primary" to="/markets">See live markets</Link>
          <Link className="lp-btn lp-btn--ghost" to="/console">Watch the agent work</Link>
        </div>
      </div>
      <LiveCard markets={data.markets} loading={data.marketsStatus === 'loading'} />
    </main>
  );
}
