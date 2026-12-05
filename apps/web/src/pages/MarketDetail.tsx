import { Link, useParams } from 'react-router-dom';
import BandGauge from '../components/markets/BandGauge';
import { MoveChip } from '../components/markets/MarketCard';
import MarketsFrame from '../components/markets/MarketsFrame';
import MarketChart from '../components/trade/MarketChart';
import { STATUS } from '../components/trade/MarketHeader';
import { Hint } from '../components/ui/Hint';
import { useNow, useRevision } from '../hooks/useClock';
import { useResource } from '../hooks/useResource';
import type { IndexHistory, IndexPoint, Market, Trade } from '../lib/api';
import { formatDuration, formatUtc, shortId } from '../lib/format';
import { SIDE_CHIP } from '../lib/sides';
import { marketBlurb } from '../lib/glossary';
import { claimPrice, marketName, marketTicker, usd } from '../lib/market';
import { fmtBand, fmtCurrent, payoutSentence, priceOf } from '../lib/price';

const REFRESH_MS = 15_000;
const NO_POINTS: IndexPoint[] = [];
const NO_TRADES: Trade[] = [];

function Fills({ trades, loading }: { trades: Trade[]; loading: boolean }) {
  return (
    <section className="t-frame mk-fills" aria-label="Recent fills">
      <div className="fh"><h2>Recent fills</h2></div>
      {loading && !trades.length ? (
        <div style={{ height: 96, padding: 12 }}><span className="skel block" aria-label="Loading fills" /></div>
      ) : !trades.length ? (
        <div className="empty"><b>No fills yet</b><span>Fills appear here as soon as someone trades against the maker.</span></div>
      ) : (
        <div className="tbl-wrap">
          <table className="tbl num">
            <thead><tr><th>Time (UTC)</th><th>Side</th><th>Size</th><th>Price</th><th>Cost</th><th>Trader</th><th>Tx</th></tr></thead>
            <tbody>
              {[...trades].reverse().slice(0, 25).map((t) => (
                <tr key={t.txHash}>
                  <td className="muted">{formatUtc(t.timestamp).slice(0, 19)}</td>
                  <td className={t.side === 'LONG' ? 'up' : 'down'}>{SIDE_CHIP[t.side]}</td>
                  <td>{t.units}</td>
                  <td>{usd(Number(t.unitPriceMicros) / 1e6, 3)}</td>
                  <td>{usd(Number(t.totalMicros) / 1e6)}</td>
                  <td className="muted">{shortId(t.taker)}</td>
                  <td>{t.hashscanUrl ? <a className="link" href={t.hashscanUrl} target="_blank" rel="noreferrer">HashScan ↗</a> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Detail({ market: m, now, revision }: { market: Market; now: number; revision: number }) {
  const history = useResource<IndexHistory>(`/v1/index/history/${encodeURIComponent(m.seriesId)}`, revision);
  const trades = useResource<{ trades: Trade[] }>(`/v1/markets/${m.address}/trades`, revision);
  const status = STATUS[m.status];
  const open = m.status === 'open';
  const price = priceOf(m);
  const ends = fmtBand(m);
  const long = claimPrice(m, 'LONG');
  const short = claimPrice(m, 'SHORT');
  return (
    <>
      <div className="t-frame mk-detail">
        <div className="mk-detail-top">
          <div>
            <h1>{marketTicker(m)} <small className="muted">{m.seriesId}</small> <span className={`chip ${status.tone}`}>{status.label}</span></h1>
            <p className="muted">{marketName(m)}. {marketBlurb(m.underlying)}</p>
          </div>
          <div className="mk-actions">
            <Link className="t-btn acc" to={`/app?market=${m.address}`}>{open ? 'Trade this market' : 'Open in trade view'}</Link>
            <a className="t-btn" href={m.hashscanUrl} target="_blank" rel="noreferrer">Contract ↗</a>
          </div>
        </div>
        <dl className="mk-stats">
          <div><dt><Hint term={price ? 'price' : 'index'}>{open ? (price ? 'Price' : 'Index') : (price ? 'Final price' : 'Final index')}</Hint></dt><dd className="mk-big num">{fmtCurrent(m)} <MoveChip market={m} /></dd></div>
          <div><dt><Hint term="band">Payout range</Hint></dt><dd className="num">{ends.lower} – {ends.upper}</dd></div>
          <div><dt><Hint term="expiry">{open ? 'Ends in' : 'Ended'}</Hint></dt><dd className="num">{open ? formatDuration(m.expiry - now) : formatUtc(m.expiry)}</dd></div>
          <div><dt><Hint term="fairValue">{m.payouts ? 'Payout' : 'Fair'}</Hint> Rises / Falls</dt><dd className="num">{long === null || short === null ? '—' : `${usd(long, 3)} / ${usd(short, 3)}`}</dd></div>
          {m.payouts && <div><dt>Paid out</dt><dd className="num">Rises {usd(Number(m.payouts.longMicros) / 1e6, 3)} · Falls {usd(Number(m.payouts.shortMicros) / 1e6, 3)}</dd></div>}
        </dl>
        <BandGauge market={m} />
        {open && (
          <div className="mk-payouts">
            <p className="muted">{payoutSentence(m, 'LONG')}</p>
            <p className="muted">{payoutSentence(m, 'SHORT')}</p>
          </div>
        )}
      </div>
      <MarketChart market={m} history={history.data?.points ?? NO_POINTS} trades={trades.data?.trades ?? NO_TRADES} now={now} loading={history.status === 'loading'} />
      <Fills trades={trades.data?.trades ?? NO_TRADES} loading={trades.status === 'loading'} />
    </>
  );
}

export default function MarketDetail() {
  const { address = '' } = useParams();
  const now = useNow();
  const [revision, refetch] = useRevision(REFRESH_MS);
  const markets = useResource<{ markets: Market[] }>('/v1/markets', revision);
  const market = markets.data?.markets.find((m) => m.address.toLowerCase() === address.toLowerCase());

  return (
    <MarketsFrame markets={markets.data?.markets} revision={revision}>
      <Link className="mk-back" to="/markets">← All markets</Link>
      <div className="col">
        {market ? <Detail market={market} now={now} revision={revision} />
          : markets.status === 'error' ? (
            <section className="t-frame empty err mk-notfound">
              <b>Could not reach the Hedgent API</b>
              <span>Check that the server is running, then retry.</span>
              <button type="button" className="t-btn acc" onClick={refetch}>Retry</button>
            </section>
          ) : markets.status === 'loading' && !markets.data ? (
            <div className="t-frame" style={{ height: 320 }}><span className="skel block" aria-label="Loading market" /></div>
          ) : (
            <section className="t-frame empty mk-notfound">
              <b>Market not found</b>
              <span>No market is listed at {address ? shortId(address) : 'this address'}.</span>
              <Link className="t-btn acc" to="/markets">Back to all markets</Link>
            </section>
          )}
      </div>
    </MarketsFrame>
  );
}
