import { useEffect, useState } from 'react';
import type { Address, Hash } from 'viem';
import type { Wallet } from '../../hooks/useWallet';
import { publicClient } from '../../hooks/useWallet';
import { useTx } from '../../hooks/useTx';
import { requestQuote, type ClaimSide, type Market, type Positions, type QuoteResponse } from '../../lib/api';
import { ERC20_ABI, MARKET_ABI, USDC } from '../../lib/chain';
import { formatMicros } from '../../lib/format';
import { Card } from '../console/primitives';
import TxStatus from './TxStatus';

type Tab = 'buy' | 'mint' | 'redeem';
const SIDE_INDEX: Record<ClaimSide, number> = { LONG: 0, SHORT: 1 };

export default function TradePanel({ market, wallet, position, now, onDone }: {
  market: Market;
  wallet: Wallet;
  position: Positions['positions'][number] | undefined;
  now: number;
  onDone: () => void;
}) {
  const [tab, setTab] = useState<Tab>(market.status === 'settled' ? 'redeem' : 'buy');
  const [side, setSide] = useState<ClaimSide>('LONG');
  const [units, setUnits] = useState('1');
  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const tx = useTx();

  useEffect(() => setQuote(null), [market.address, side, units, wallet.account]);
  useEffect(() => setTab(market.status === 'settled' ? 'redeem' : 'buy'), [market.address, market.status]);

  const client = wallet.walletClient;
  const ready = !!client && !wallet.wrongChain;
  const open = market.status === 'open';
  const n = Math.max(0, Math.floor(Number(units) || 0));

  /** Approve only when the current allowance is short; keeps one tx when possible. */
  async function ensureAllowance(token: Address, amount: bigint, label: string): Promise<boolean> {
    if (!client || !wallet.account) return false;
    const current = await publicClient.readContract({ address: token, abi: ERC20_ABI, functionName: 'allowance', args: [wallet.account, market.address] });
    if (current >= amount) return true;
    return tx.run(label, () => client.writeContract({ address: token, abi: ERC20_ABI, functionName: 'approve', args: [market.address, amount] }));
  }

  async function finish(label: string, send: () => Promise<Hash>) {
    if (await tx.run(label, send)) onDone();
  }

  async function getQuote() {
    if (!wallet.account) return;
    setQuoteError(null);
    try {
      setQuote(await requestQuote({ market: market.address, side, units: n, taker: wallet.account }));
    } catch (err) {
      setQuoteError(err instanceof Error ? err.message : 'Quote failed');
    }
  }

  async function buy() {
    if (!client || !quote) return;
    const total = BigInt(quote.totalMicros);
    if (!(await ensureAllowance(USDC, total, 'Approve USDC'))) return;
    const q = quote.quote;
    await finish(`Buy ${q.maxUnits} ${q.side}`, () => client.writeContract({
      address: market.address,
      abi: MARKET_ABI,
      functionName: 'fill',
      args: [{
        side: SIDE_INDEX[q.side], maxUnits: BigInt(q.maxUnits), unitPriceMicros: BigInt(q.unitPriceMicros),
        validUntil: BigInt(q.validUntil), nonce: BigInt(q.nonce), taker: q.taker,
      }, q.signature, BigInt(q.maxUnits), total],
    }));
    setQuote(null);
  }

  async function mint() {
    if (!client) return;
    if (!(await ensureAllowance(USDC, BigInt(n) * 1_000_000n, 'Approve USDC'))) return;
    await finish(`Mint ${n} pair${n === 1 ? '' : 's'}`, () => client.writeContract({ address: market.address, abi: MARKET_ABI, functionName: 'mintPair', args: [BigInt(n)] }));
  }

  async function redeem(which: ClaimSide) {
    if (!client || !position) return;
    const held = BigInt(which === 'LONG' ? position.longUnits : position.shortUnits);
    const token = which === 'LONG' ? market.longToken : market.shortToken;
    if (!(await ensureAllowance(token, held, `Approve ${which}`))) return;
    await finish(`Redeem ${held} ${which}`, () => client.writeContract({ address: market.address, abi: MARKET_ABI, functionName: 'redeem', args: [SIDE_INDEX[which], held] }));
  }

  const quoteLeft = quote ? quote.quote.validUntil - now : 0;
  const tabs: { id: Tab; label: string; enabled: boolean }[] = [
    { id: 'buy', label: 'Buy LONG / SHORT', enabled: open },
    { id: 'mint', label: 'Mint pair', enabled: open },
    { id: 'redeem', label: 'Redeem', enabled: market.status === 'settled' },
  ];

  return (
    <Card id="trade-panel-h" title={`Trade · ${market.seriesId}`} className="term-card--ticket" aside={<a className="term-link" href={market.hashscanUrl} target="_blank" rel="noreferrer">Contract ↗</a>}>
      <div className="trade-tabs" role="tablist" aria-label="Action">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} disabled={!t.enabled}
            className={`trade-tab${tab === t.id ? ' is-active' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      {!ready && <p className="term-note">Connect a wallet on Hedera testnet to trade.</p>}

      {tab === 'buy' && open && (
        <>
          <div className="term-side" role="group" aria-label="Side">
            {(['LONG', 'SHORT'] as const).map((s) => (
              <button key={s} type="button" aria-pressed={side === s}
                className={`term-side-btn term-side-btn--${s.toLowerCase()}${side === s ? ' is-active' : ''}`} onClick={() => setSide(s)}>
                {s}<small>{s === 'LONG' ? 'Pays more if AI costs rise' : 'Pays more if AI costs fall'}</small>
              </button>
            ))}
          </div>
          <UnitsField units={units} onChange={setUnits} />
          {quote && quoteLeft > 0 ? (
            <dl className="term-est">
              <div><dt>Price / claim</dt><dd className="term-est-hi">${formatMicros(quote.quote.unitPriceMicros)}</dd></div>
              <div><dt>Total</dt><dd>${formatMicros(quote.totalMicros)}</dd></div>
              <div><dt>Quote expires</dt><dd>{quoteLeft}s</dd></div>
            </dl>
          ) : (
            <p className="term-note">Fair value now: ${market.fairMicros ? formatMicros(side === 'LONG' ? market.fairMicros.long : market.fairMicros.short) : '—'} per claim. Each claim pays up to $1.00 at settlement.</p>
          )}
          {quoteError && <p role="alert" className="term-note trade-error">{quoteError}</p>}
          {quote && quoteLeft > 0
            ? <button type="button" className="term-btn term-btn--primary" disabled={!ready || tx.busy} onClick={() => void buy()}>Buy {quote.quote.maxUnits} {quote.quote.side}</button>
            : <button type="button" className="term-btn term-btn--primary" disabled={!ready || n < 1} onClick={() => void getQuote()}>Get quote</button>}
        </>
      )}

      {tab === 'mint' && open && (
        <>
          <p className="term-note">Lock $1.00 USDC per pair and receive 1 LONG + 1 SHORT. Together they always redeem for exactly $1.00.</p>
          <UnitsField units={units} onChange={setUnits} />
          <button type="button" className="term-btn term-btn--primary" disabled={!ready || n < 1 || tx.busy} onClick={() => void mint()}>
            Mint {n} pair{n === 1 ? '' : 's'} for ${n}.00
          </button>
        </>
      )}

      {tab === 'redeem' && (
        market.status !== 'settled' ? <p className="term-note">Redemption opens after settlement.</p>
        : !position ? <p className="term-note">You hold no claims in this market.</p>
        : (
          <>
            <dl className="term-est">
              <div><dt>LONG held</dt><dd>{position.longUnits}</dd></div>
              <div><dt>SHORT held</dt><dd>{position.shortUnits}</dd></div>
              <div><dt>Redeemable</dt><dd className="term-est-hi">${position.valueMicros ? formatMicros(position.valueMicros) : '—'}</dd></div>
            </dl>
            <div className="trade-actions">
              {position.longUnits !== '0' && <button type="button" className="term-btn term-btn--primary" disabled={!ready || tx.busy} onClick={() => void redeem('LONG')}>Redeem LONG</button>}
              {position.shortUnits !== '0' && <button type="button" className="term-btn term-btn--primary" disabled={!ready || tx.busy} onClick={() => void redeem('SHORT')}>Redeem SHORT</button>}
            </div>
          </>
        )
      )}

      {!open && tab !== 'redeem' && <p className="term-note">Trading is closed for this market.</p>}
      <TxStatus state={tx.state} />
    </Card>
  );
}

function UnitsField({ units, onChange }: { units: string; onChange: (v: string) => void }) {
  return (
    <label className="term-field">
      <span>Units</span>
      <input type="number" min="1" step="1" inputMode="numeric" value={units} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
