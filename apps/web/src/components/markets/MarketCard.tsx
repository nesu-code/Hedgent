import { Link } from 'react-router-dom';
import { useDemoMode } from '../../lib/demo';
import type { ClaimSide, IndexHistory, Market } from '../../lib/api';
import { useResource } from '../../hooks/useResource';
import { formatLeft, formatUtc } from '../../lib/format';
import { askPrice, bestMultiple, feeNote, fmtMultiple, fmtPayout, isLongShot } from '../../lib/market';
import { buttonFor, sideSubtitle } from '../../lib/sides';
import { fmtCurrent, marketQuestion, priceMove, priceOf, rangeLine } from '../../lib/price';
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
  const times = cost !== null && cost > 0 ? bestMultiple(cost) : null;
  return (
    <Link className={`mk-side mk-above ${side === 'LONG' ? 'up' : 'down'}`} to={`/app?market=${market.address}&side=${side}`}>
      <b>{buttonFor(market, side)}{sideSubtitle(market, side) && <small className="mk-sub">{sideSubtitle(market, side)}</small>}{isLongShot(cost) && <span className="chip mk-longshot">Long shot</span>}</b>
      <span className="num mk-est" title={feeNote(market)}>
        {cost === null || times === null ? 'Waiting for a price' : `Est. $10 → up to ${fmtPayout(Math.floor((10 / cost) * 10) / 10)} (${fmtMultiple(times)})`}
      </span>
    </Link>
  );
}

/** An open market as a question. The title link stretches over the card; the two side buttons sit above it. */
export default function MarketCard({ market: m, now, revision }: { market: Market; now: number; revision: number }) {
  const price = priceOf(m);
  const demo = useDemoMode();
  const history = useResource<IndexHistory>(`/v1/index/history/${encodeURIComponent(m.seriesId)}`, revision);
  return (
    <article className="t-frame mk-card">
      <h2><Link className="mk-stretch" to={`/app?market=${m.address}`}>{marketQuestion(m, now)}</Link></h2>
      <div className="mk-idx">
        <div>
          <div className="mk-big num">{fmtCurrent(m)} <MoveChip market={m} /></div>
          <div className="mk-label">{demo ? `Snapshot · ends ${formatUtc(m.expiry).slice(0, 16)}` : `${formatLeft(m.expiry - now)} left`}</div>
        </div>
        <Sparkline points={history.data?.points} loading={history.status === 'loading'} price={price} />
      </div>
      <div>
        <BandGauge market={m} />
        <p className="mk-range muted num">{rangeLine(m)}</p>
      </div>
      <div className="mk-sides">
        <SideButton market={m} side="LONG" />
        <SideButton market={m} side="SHORT" />
      </div>
    </article>
  );
}
