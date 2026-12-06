import { Link } from 'react-router-dom';
import type { ClaimSide, IndexHistory, Market } from '../../lib/api';
import { useResource } from '../../hooks/useResource';
import { formatLeft } from '../../lib/format';
import { askPrice, usd } from '../../lib/market';
import { fmtCurrent, fmtRange, marketQuestion, priceMove, priceOf } from '../../lib/price';
import BandGauge from './BandGauge';
import Sparkline from './Sparkline';

export function MoveChip({ market }: { market: Market }) {
  const move = priceMove(market);
  if (move === null) return null;
  const tone = move === 0 ? '' : move > 0 ? 'up' : 'down';
  return <span className={`chip ${tone}`}>{move >= 0 ? '+' : ''}{move.toFixed(2)}%</span>;
}

/** One side of the question: what it costs, what it can pay. Dashes until the first price reading. */
function SideButton({ market, side }: { market: Market; side: ClaimSide }) {
  const cost = askPrice(market, side);
  const times = cost !== null && cost > 0 ? Math.floor((1 / cost) * 10) / 10 : null;
  return (
    <Link className={`mk-side mk-above ${side === 'LONG' ? 'up' : 'down'}`} to={`/app?market=${market.address}&side=${side}`}>
      <b>{market.underlying?.kind === 'polymarket' ? (side === 'LONG' ? 'Odds go up' : 'Odds go down') : side === 'LONG' ? 'Price goes up' : 'Price goes down'}</b>
      <span className="num">
        {cost === null || times === null ? 'Waiting for a price' : `Put in $10, get up to ${usd(Math.floor((10 / cost) * 10) / 10)} (${times}x)`}
      </span>
    </Link>
  );
}

/** An open market as a question. The title link stretches over the card; the two side buttons sit above it. */
export default function MarketCard({ market: m, now, revision }: { market: Market; now: number; revision: number }) {
  const price = priceOf(m);
  const history = useResource<IndexHistory>(`/v1/index/history/${encodeURIComponent(m.seriesId)}`, revision);
  return (
    <article className="t-frame mk-card">
      <h2><Link className="mk-stretch" to={`/app?market=${m.address}`}>{marketQuestion(m, now)}</Link></h2>
      <div className="mk-idx">
        <div>
          <div className="mk-big num">{fmtCurrent(m)} <MoveChip market={m} /></div>
          <div className="mk-label">{formatLeft(m.expiry - now)} left</div>
        </div>
        <Sparkline points={history.data?.points} loading={history.status === 'loading'} price={price} />
      </div>
      <div>
        <BandGauge market={m} />
        <p className="mk-range muted num">Pays out between {fmtRange(m)}</p>
      </div>
      <div className="mk-sides">
        <SideButton market={m} side="LONG" />
        <SideButton market={m} side="SHORT" />
      </div>
    </article>
  );
}
