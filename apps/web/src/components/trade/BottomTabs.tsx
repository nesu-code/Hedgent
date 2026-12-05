import { useState } from 'react';
import type { Market, Positions, Trade } from '../../lib/api';
import { formatDuration, formatUtc, shortId } from '../../lib/format';
import { band, marketName, marketTicker, usd } from '../../lib/market';

type Tab = 'positions' | 'trades' | 'info';

export default function BottomTabs({ market, markets, positions, trades, connected, onSelect, now }: {
  market: Market;
  markets: Market[];
  positions: Positions | undefined;
  trades: Trade[];
  connected: boolean;
  onSelect: (address: string) => void;
  now: number;
}) {
  const [tab, setTab] = useState<Tab>('positions');
  const rows = positions?.positions ?? [];
  const byAddress = new Map<string, Market>(markets.map((m) => [m.address, m]));
  const { lower, upper } = band(market);

  return (
    <section className="px-bottom" aria-label="Account and market details">
      <div className="px-tabs" role="tablist">
        {([['positions', `Positions${rows.length ? ` (${rows.length})` : ''}`], ['trades', `Trades (${trades.length})`], ['info', 'Market info']] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'is-active' : ''} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {tab === 'positions' && (
        !connected ? <p className="px-empty">Connect a wallet to see your positions.</p>
        : !rows.length ? <p className="px-empty">No open positions. Buy Long or Short to start.</p>
        : (
          <table className="px-table">
            <thead><tr><th>Market</th><th>Long</th><th>Short</th><th>Value</th><th>Status</th><th /></tr></thead>
            <tbody>
              {rows.map((p) => {
                const m = byAddress.get(p.market);
                return (
                  <tr key={p.market}>
                    <td><b>{m ? marketTicker(m) : '—'}</b> <span className="term-dim">{p.seriesId}</span></td>
                    <td className="px-up">{p.longUnits}</td>
                    <td className="px-down">{p.shortUnits}</td>
                    <td>{p.valueMicros ? usd(Number(p.valueMicros) / 1e6) : '—'} <span className="term-dim">{p.valueKind === 'redeemable' ? 'redeemable' : 'mark'}</span></td>
                    <td>{p.status}</td>
                    <td>{p.market !== market.address && <button type="button" className="px-link" onClick={() => onSelect(p.market)}>{p.status === 'settled' ? 'Redeem' : 'View'}</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )
      )}

      {tab === 'trades' && (
        !trades.length ? <p className="px-empty">No fills in this market yet.</p>
        : (
          <table className="px-table">
            <thead><tr><th>Time</th><th>Side</th><th>Size</th><th>Price</th><th>Trader</th><th>Tx</th></tr></thead>
            <tbody>
              {[...trades].reverse().map((t) => (
                <tr key={t.txHash}>
                  <td>{formatUtc(t.timestamp).slice(11, 19)}</td>
                  <td className={t.side === 'LONG' ? 'px-up' : 'px-down'}>{t.side}</td>
                  <td>{t.units}</td>
                  <td>{usd(Number(t.unitPriceMicros) / 1e6, 3)}</td>
                  <td className="term-mono">{shortId(t.taker)}</td>
                  <td>{t.hashscanUrl ? <a className="px-link" href={t.hashscanUrl} target="_blank" rel="noreferrer">HashScan ↗</a> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      )}

      {tab === 'info' && (
        <dl className="px-info">
          <div><dt>Market</dt><dd>{marketName(market)} <span className="term-dim">({market.seriesId})</span></dd></div>
          <div><dt>Underlying</dt><dd>{market.underlying ? (market.underlying.kind === 'hbar-usd' ? market.underlying.priceSku : market.underlying.kind === 'gpu' ? market.underlying.gpuSku : `${market.underlying.llmPercent}% ${market.underlying.modelSku} + ${100 - market.underlying.llmPercent}% ${market.underlying.gpuSku}`) : '—'}</dd></div>
          <div><dt>Payout</dt><dd>LONG pays $0 at index ≤ {lower}, $1 at ≥ {upper}, linear between. SHORT pays the rest.</dd></div>
          <div><dt>Expiry</dt><dd>{formatUtc(market.expiry)} {market.status === 'open' && <span className="term-dim">({formatDuration(market.expiry - now)})</span>}</dd></div>
          <div><dt>Settlement deadline</dt><dd>{formatUtc(market.settlementDeadline)}</dd></div>
          <div><dt>Data mode</dt><dd>{market.underlying?.mode === 'live' ? 'Live public feed, anchored on Hedera HCS' : 'Operator-recorded reading'}</dd></div>
          <div><dt>Contract</dt><dd><a className="px-link" href={market.hashscanUrl} target="_blank" rel="noreferrer">{shortId(market.address)} ↗</a></dd></div>
          {market.index && <div><dt>Latest evidence</dt><dd><a className="px-link" href={`/v1/index/evidence/${market.index.evidenceHash}`} target="_blank" rel="noreferrer">{shortId(market.index.evidenceHash)} ↗</a></dd></div>}
        </dl>
      )}
    </section>
  );
}
