import { useState, type ReactNode } from 'react';
import { evidenceHref } from '../../lib/demo';
import type { Market, Positions, Trade } from '../../lib/api';
import { formatDuration, formatUtc, shortId } from '../../lib/format';
import { Link } from 'react-router-dom';
import { Hint, InfoTip } from '../ui/Hint';
import { claimPrice, indexValue, isThreshold, marketName, marketTicker, usd } from '../../lib/market';
import { chipFor } from '../../lib/sides';
import { bandRule, fmtCurrent, formatPrice, priceOf } from '../../lib/price';

type Tab = 'positions' | 'trades' | 'info';

export default function BottomTabs({ market, markets, positions, trades, tradesLoading, positionsLoading, connected, onSelect, now }: {
  market: Market;
  markets: Market[];
  positions: Positions | undefined;
  trades: Trade[];
  tradesLoading: boolean;
  positionsLoading: boolean;
  connected: boolean;
  onSelect: (address: string) => void;
  now: number;
}) {
  const [tab, setTab] = useState<Tab>('positions');
  const rows = positions?.positions ?? [];
  const byAddress = new Map<string, Market>(markets.map((m) => [m.address, m]));
  const price = priceOf(market);
  const idx = indexValue(market);

  const rowsSkeleton = (
    <div className="fb" style={{ display: 'grid', gap: 12 }} aria-label="Loading">
      <span className="skel" style={{ width: '100%', height: 18 }} /><span className="skel" style={{ width: '80%', height: 18 }} /><span className="skel" style={{ width: '60%', height: 18 }} />
    </div>
  );
  const empty = (title: string, hint: ReactNode) => <div className="empty"><b>{title}</b><span>{hint}</span></div>;
  const howLink = <Link className="link" to="/docs">How it works</Link>;
  const endsAt = new Date(market.expiry * 1000);
  const u = market.underlying;
  const tracked = u ? ('priceSku' in u ? u.priceSku : u.kind === 'gpu' ? u.gpuSku : `${u.llmPercent}% ${u.modelSku} + ${100 - u.llmPercent}% ${u.gpuSku}`) : '—';
  const tabs = [['positions', `Positions${rows.length ? ` ${rows.length}` : ''}`], ['trades', `Activity ${trades.length}`], ['info', 'Market info']] as const;

  return (
    <section className="t-frame" aria-label="Account and market details">
      <div className="fh">
        <div className="tabs" role="tablist">
          {tabs.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        <InfoTip term={tab === 'positions' ? 'positions' : tab === 'trades' ? 'activity' : 'marketInfo'} />
        {tab === 'trades' && <span className="muted" style={{ fontSize: 13 }}>Recent fills on this market</span>}
      </div>

      {tab === 'positions' && (
        !connected ? empty('Connect a wallet to see your positions', howLink)
        : positionsLoading && !positions ? rowsSkeleton
        : !rows.length ? empty('No positions yet', <>Pick a side in the panel on the right. {howLink}</>)
        : (
          <div className="tbl-wrap">
            <table className="tbl num">
              <thead><tr><th>Market</th><th><Hint term="long">Rises</Hint></th><th><Hint term="short">Falls</Hint></th><th>Value</th><th>Status</th><th /></tr></thead>
              <tbody>
                {rows.map((p) => {
                  const m = byAddress.get(p.market);
                  return (
                    <tr key={p.market} className={p.market === market.address ? 'sel' : undefined}>
                      <td><b>{m ? marketTicker(m) : '—'}</b> <span className="dim">{p.seriesId}</span></td>
                      <td className="up">{p.longUnits}</td>
                      <td className="down">{p.shortUnits}</td>
                      <td>{p.valueMicros ? usd(Number(p.valueMicros) / 1e6) : '—'} <span className="dim">{p.valueKind === 'redeemable' ? 'redeemable' : 'mark'}</span></td>
                      <td><span className={`chip ${p.status === 'open' ? 'up' : p.status === 'settled' ? 'acc' : 'warn'}`}>{p.status}</span></td>
                      <td>{p.market !== market.address && <button type="button" className="t-btn sm" onClick={() => onSelect(p.market)}>{p.status === 'settled' ? 'Redeem' : 'View'}</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}

      {tab === 'trades' && (
        tradesLoading && !trades.length ? rowsSkeleton
        : !trades.length ? empty('No fills yet', 'Fills appear here as soon as someone trades against the maker.')
        : (
          <div className="tbl-wrap">
            <table className="tbl num">
              <thead><tr><th>Time (UTC)</th><th>Side</th><th>Size</th><th>Price</th><th>Cost</th><th>Trader</th><th>Tx</th></tr></thead>
              <tbody>
                {[...trades].reverse().map((t) => (
                  <tr key={t.txHash}>
                    <td className="muted">{formatUtc(t.timestamp).slice(11, 19)}</td>
                    <td className={t.side === 'LONG' ? 'up' : 'down'}>{chipFor(market, t.side)}</td>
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
        )
      )}

      {tab === 'info' && (
        <>
          <dl className="info">
            <div><dt>Tracks</dt><dd>{tracked}</dd></div>
            <div><dt>Ends</dt><dd>{endsAt.toLocaleString()} {market.status === 'open' && <span className="dim">({formatDuration(market.expiry - now)} left)</span>}</dd></div>
            <div><dt>{isThreshold(market) ? 'Strike / Now' : 'Opened at / Now'}</dt><dd className="num">{price ? formatPrice(price, price.baseline) : '100.00'} / {fmtCurrent(market)}</dd></div>
            <div><dt>How it settles</dt><dd>The final price is published on Hedera, then winners redeem for USDC.</dd></div>
            <div>
              <dt>Links</dt>
              <dd>
                <a className="link" href={market.hashscanUrl} target="_blank" rel="noreferrer">Contract ↗</a>
                {market.index && <> · <a className="link" href={evidenceHref(market.index.evidenceHash)} target="_blank" rel="noreferrer">Latest evidence ↗</a></>}
              </dd>
            </div>
          </dl>
          <details className="tech">
            <summary>Technical details</summary>
            <dl className="info">
              <div><dt><Hint term="market">Market</Hint></dt><dd>{marketName(market)} <span className="dim">({market.seriesId})</span></dd></div>
              {idx !== null && <div><dt><Hint term="index">Index (100 at open)</Hint></dt><dd className="num">{idx.toFixed(2)}</dd></div>}
              <div><dt><Hint term="pairRule">Payout rule</Hint></dt><dd>{bandRule(market)} Fully collateralized.</dd></div>
              <div><dt><Hint term="fairValue">Fair value</Hint> Rises / Falls</dt><dd className="num">{claimPrice(market, 'LONG') === null ? '—' : `${usd(claimPrice(market, 'LONG') ?? 0, 3)} / ${usd(claimPrice(market, 'SHORT') ?? 0, 3)}`}</dd></div>
              <div><dt><Hint term="settlementDeadline">Settlement deadline</Hint></dt><dd>{formatUtc(market.settlementDeadline)}</dd></div>
              <div><dt><Hint term={market.underlying?.mode === 'live' ? 'live' : 'replay'}>Data mode</Hint></dt><dd>{market.underlying?.mode === 'live' ? 'Live public feed, anchored on Hedera HCS' : 'Operator-recorded reading'}</dd></div>
              <div><dt>Contract address</dt><dd>{shortId(market.address)}</dd></div>
            </dl>
          </details>
        </>
      )}
    </section>
  );
}
