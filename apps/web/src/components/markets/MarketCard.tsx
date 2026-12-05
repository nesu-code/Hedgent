import { Link } from 'react-router-dom';
import type { IndexHistory, Market } from '../../lib/api';
import { useResource } from '../../hooks/useResource';
import { formatDuration } from '../../lib/format';
import { marketBlurb } from '../../lib/glossary';
import { claimPrice, marketTicker, usd } from '../../lib/market';
import { fmtCurrent, priceMove, priceOf } from '../../lib/price';
import { Hint } from '../ui/Hint';
import { STATUS } from '../trade/MarketHeader';
import BandGauge from './BandGauge';
import Sparkline from './Sparkline';

export function MoveChip({ market }: { market: Market }) {
  const move = priceMove(market);
  if (move === null) return null;
  const tone = move === 0 ? '' : move > 0 ? 'up' : 'down';
  return <span className={`chip ${tone}`}>{move >= 0 ? '+' : ''}{move.toFixed(2)}%</span>;
}

/** An open market. The title link is stretched over the card; Trade and the hints sit above it. */
export default function MarketCard({ market: m, now, revision }: { market: Market; now: number; revision: number }) {
  const price = priceOf(m);
  const status = STATUS[m.status];
  const long = claimPrice(m, 'LONG');
  const short = claimPrice(m, 'SHORT');
  const history = useResource<IndexHistory>(`/v1/index/history/${encodeURIComponent(m.seriesId)}`, revision);
  return (
    <article className="t-frame mk-card">
      <header className="mk-card-top">
        <h2>
          <Link className="mk-stretch" to={`/markets/${m.address}`}><b>{marketTicker(m)}</b></Link> <small className="muted">{m.seriesId}</small>
        </h2>
        <span className={`chip ${status.tone}`}>{status.label}</span>
      </header>
      <p className="mk-blurb muted">{marketBlurb(m.underlying)}</p>
      <div className="mk-idx">
        <div>
          <div className="mk-label"><span className="mk-above"><Hint term={price ? 'price' : 'index'}>{price ? 'Price' : 'Index'}</Hint></span></div>
          <div className="mk-big num">{fmtCurrent(m)} <MoveChip market={m} /></div>
        </div>
        <Sparkline points={history.data?.points} loading={history.status === 'loading'} price={price} />
      </div>
      <div>
        <div className="mk-label"><span className="mk-above"><Hint term="band">Payout range</Hint></span></div>
        <BandGauge market={m} />
      </div>
      <dl className="mk-meta num">
        <div><dt><span className="mk-above"><Hint term="fairValue">Fair</Hint></span> Rises</dt><dd className="up">{long === null ? '—' : usd(long, 3)}</dd></div>
        <div><dt><span className="mk-above"><Hint term="fairValue">Fair</Hint></span> Falls</dt><dd className="down">{short === null ? '—' : usd(short, 3)}</dd></div>
        <div><dt><span className="mk-above"><Hint term="expiry">Ends in</Hint></span></dt><dd>{formatDuration(m.expiry - now)}</dd></div>
      </dl>
      <Link className="t-btn acc mk-above mk-trade" to={`/app?market=${m.address}`}>Trade</Link>
    </article>
  );
}
