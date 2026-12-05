import { useEffect, useState, type ReactNode } from 'react';
import type { Address, Hash } from 'viem';
import { useTx } from '../../hooks/useTx';
import { publicClient, type Wallet } from '../../hooks/useWallet';
import { requestQuote, type ClaimSide, type Market, type Positions } from '../../lib/api';
import { ERC20_ABI, FAUCETS, MARKET_ABI, txUrl, USDC } from '../../lib/chain';
import { band, claimPrice, SPREAD, usd } from '../../lib/market';
import { breakEvenLevel, fmtLevel, payoutSentence, priceOf } from '../../lib/price';
import { useToast } from '../app/Toasts';
import { Hint, InfoTip } from '../ui/Hint';
import BandPayoff from './BandPayoff';
import TxStatus from './TxStatus';

type Mode = 'trade' | 'mint' | 'redeem';
type Position = Positions['positions'][number];
const SIDE_INDEX: Record<ClaimSide, number> = { LONG: 0, SHORT: 1 };
const PRESETS = [1, 5, 10];

function Row({ label, value, tone }: { label: ReactNode; value: string; tone?: string }) {
  return (
    <div>
      <span>{label}</span>
      <span className={tone}>{value}</span>
    </div>
  );
}

export default function OrderPanel({ market, wallet, position, usdcMicros, onDone }: {
  market: Market;
  wallet: Wallet;
  position: Position | undefined;
  usdcMicros: string | undefined;
  onDone: () => void;
}) {
  const settled = market.status === 'settled';
  const open = market.status === 'open';
  const [mode, setMode] = useState<Mode>(settled ? 'redeem' : 'trade');
  const [side, setSide] = useState<ClaimSide>('LONG');
  const [units, setUnits] = useState(1);
  const tx = useTx();
  const toast = useToast();

  // Surface each finished transaction as a toast; the inline status line keeps the live signing/pending steps.
  const { phase } = tx.state;
  useEffect(() => {
    const st = tx.state;
    if (st.phase === 'confirmed') {
      toast(st.label, undefined, 'up', { label: 'Confirmed on Hedera', value: st.label, left: 'Testnet', right: <a className="link" href={txUrl(st.hash)} target="_blank" rel="noreferrer">HashScan ↗</a> });
    } else if (st.phase === 'failed') {
      toast(`${st.label} failed`, st.message, 'down');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  useEffect(() => setMode(settled ? 'redeem' : 'trade'), [market.address, settled]);

  const client = wallet.walletClient;
  const ready = !!client && !wallet.wrongChain;
  const fair = claimPrice(market, side) ?? 0;
  const estPrice = Math.min(1, fair * (1 + SPREAD));
  const cost = estPrice * units;
  const balance = usdcMicros ? Number(usdcMicros) / 1e6 : 0;
  const { lower, upper } = band(market);
  const price = priceOf(market);
  const what = price ? 'price' : 'index';

  async function ensureAllowance(token: Address, amount: bigint, label: string) {
    if (!client || !wallet.account) return false;
    const current = await publicClient.readContract({ address: token, abi: ERC20_ABI, functionName: 'allowance', args: [wallet.account, market.address] });
    return current >= amount || tx.run(label, () => client.writeContract({ address: token, abi: ERC20_ABI, functionName: 'approve', args: [market.address, amount] }));
  }

  async function finish(label: string, send: () => Promise<Hash>) {
    if (await tx.run(label, send)) onDone();
  }

  async function buy() {
    if (!client || !wallet.account) return;
    let quote;
    try {
      quote = await requestQuote({ market: market.address, side, units, taker: wallet.account });
    } catch (err) {
      await tx.run('Get quote', () => Promise.reject(err));
      return;
    }
    const total = BigInt(quote.totalMicros);
    if (!(await ensureAllowance(USDC, total, 'Approve USDC'))) return;
    const q = quote.quote;
    await finish(`Buy ${units} ${side} @ ${usd(Number(q.unitPriceMicros) / 1e6, 3)}`, () => client.writeContract({
      address: market.address,
      abi: MARKET_ABI,
      functionName: 'fill',
      args: [{
        side: SIDE_INDEX[q.side], maxUnits: BigInt(q.maxUnits), unitPriceMicros: BigInt(q.unitPriceMicros),
        validUntil: BigInt(q.validUntil), nonce: BigInt(q.nonce), taker: q.taker,
      }, q.signature, BigInt(q.maxUnits), total],
    }));
  }

  async function mint() {
    if (!client) return;
    if (!(await ensureAllowance(USDC, BigInt(units) * 1_000_000n, 'Approve USDC'))) return;
    await finish(`Mint ${units} pair${units === 1 ? '' : 's'}`, () => client.writeContract({ address: market.address, abi: MARKET_ABI, functionName: 'mintPair', args: [BigInt(units)] }));
  }

  async function redeem(which: ClaimSide) {
    if (!client || !position) return;
    const held = BigInt(which === 'LONG' ? position.longUnits : position.shortUnits);
    const token = which === 'LONG' ? market.longToken : market.shortToken;
    if (!(await ensureAllowance(token, held, `Approve ${which}`))) return;
    await finish(`Redeem ${held} ${which}`, () => client.writeContract({ address: market.address, abi: MARKET_ABI, functionName: 'redeem', args: [SIDE_INDEX[which], held] }));
  }

  const modes: { id: Mode; label: string; enabled: boolean }[] = [
    { id: 'trade', label: 'Trade', enabled: open },
    { id: 'mint', label: 'Mint pair', enabled: open },
    { id: 'redeem', label: 'Redeem', enabled: settled },
  ];

  const unitsInput = (
    <div className="field">
      <div className="field-top"><label htmlFor="px-units">Size (<Hint term="claim">claims</Hint>)</label><span className="num">max 10</span></div>
      <div className="inp">
        <button type="button" className="step" aria-label="Decrease size" onClick={() => setUnits((u) => Math.max(1, u - 1))}>−</button>
        <input id="px-units" type="number" min={1} max={10} inputMode="numeric" value={units} style={{ textAlign: 'center' }}
          onChange={(e) => setUnits(Math.min(10, Math.max(1, Math.floor(Number(e.target.value) || 1))))} />
        <button type="button" className="step" aria-label="Increase size" onClick={() => setUnits((u) => Math.min(10, u + 1))}>+</button>
      </div>
      <div className="quick">
        {PRESETS.map((p) => (
          <button key={p} type="button" aria-pressed={units === p} onClick={() => setUnits(p)}>{p}</button>
        ))}
      </div>
    </div>
  );

  const cta = (label: string, onClick: () => void, extraClass = '', disabled = false) => {
    if (!wallet.account) return <button type="button" className="cta" onClick={() => void wallet.connect()}>{wallet.hasProvider ? 'Connect wallet' : 'Install MetaMask'}</button>;
    if (wallet.wrongChain) return <button type="button" className="cta warn" onClick={() => void wallet.switchChain()}>Switch to Hedera testnet</button>;
    return <button type="button" className={`cta ${extraClass}`} disabled={!ready || tx.busy || disabled} onClick={onClick}>{tx.busy ? 'Confirm in wallet…' : label}</button>;
  };

  const safety = <p className="note"><Hint term="collateral">Fully collateralized</Hint>: every claim is backed $1 in the market contract. No leverage, no liquidation, the most you can lose is what you pay.</p>;

  return (
    <aside className="t-frame order" aria-label="Order">
      <div className="fh">
        <div className="seg" role="tablist" aria-label="Order type">
          {modes.map((m) => (
            <button key={m.id} type="button" role="tab" aria-selected={mode === m.id} disabled={!m.enabled} onClick={() => setMode(m.id)}>{m.label}</button>
          ))}
        </div>
        <InfoTip term={mode === 'mint' ? 'mintPair' : mode === 'redeem' ? 'redeem' : 'quote'} />
      </div>
      <div className="form">
        {mode === 'trade' && open && (
          <>
            <div className="t-side" role="group" aria-label="Side">
              <button type="button" aria-pressed={side === 'LONG'} className="l" onClick={() => setSide('LONG')}>
                Long <span className="num">{usd(claimPrice(market, 'LONG') ?? 0, 3)}</span>
              </button>
              <button type="button" aria-pressed={side === 'SHORT'} className="s" onClick={() => setSide('SHORT')}>
                Short <span className="num">{usd(claimPrice(market, 'SHORT') ?? 0, 3)}</span>
              </button>
            </div>
            <p className="hint">{payoutSentence(market, side)}<InfoTip term={side === 'LONG' ? 'long' : 'short'} /></p>
            {unitsInput}
            <div className="levels">
              <div className="lvl floor"><span><Hint term="maxLoss">Max loss</Hint></span><b className="num">{usd(cost)}</b><em>paid up front</em></div>
              <div className="lvl cap"><span><Hint term="maxPayout">Max payout</Hint></span><b className="num">{usd(units)}</b><em>{what} {side === 'LONG' ? `≥ ${fmtLevel(market, upper)}` : `≤ ${fmtLevel(market, lower)}`}</em></div>
            </div>
            <div className="t-payoff"><BandPayoff market={market} side={side} price={estPrice} /></div>
            <p className="hint">Payout per claim at <Hint term="expiry">expiry</Hint>, by final <Hint term={price ? 'price' : 'index'}>{what}</Hint>. Orange dashed line: the latest reading. Dot: <Hint term="breakEven">break-even</Hint>.</p>
            <div className="rows">
              <Row label={<Hint term="quote">Est. price / claim</Hint>} value={usd(estPrice, 3)} />
              <Row label={<Hint term="spread">Spread</Hint>} value={`~${SPREAD * 100}% over fair value`} />
              <Row label={<>You pay (<Hint term="collateral">collateral</Hint>)</>} value={usd(cost)} />
              <Row label={<Hint term="maxProfit">Max profit</Hint>} value={usd(units - cost)} tone={side === 'LONG' ? 'up' : 'down'} />
              <Row label={<Hint term="breakEven">Break-even {what}</Hint>} value={breakEvenLevel(market, side, estPrice)} />
              <Row label={<Hint term="leverage">Leverage · Liquidation</Hint>} value="None · Never" />
            </div>
            {cta(`${side === 'LONG' ? 'Buy Long' : 'Buy Short'} · ${usd(cost)}`, () => void buy(), side === 'LONG' ? 'long' : 'short', cost > balance && !!wallet.account)}
            {wallet.account && cost > balance && <p className="hint down">Not enough USDC. <a className="link" href={FAUCETS.usdc} target="_blank" rel="noreferrer">Get test USDC ↗</a></p>}
            {safety}
          </>
        )}

        {mode === 'mint' && open && (
          <>
            <p className="hint">Lock $1 per pair, get 1 LONG + 1 SHORT. A pair always redeems for exactly $1, so you can sell one side and keep the other.<InfoTip term="pairRule" /></p>
            {unitsInput}
            <div className="rows">
              <Row label="You pay" value={usd(units)} />
              <Row label="You get" value={`${units} LONG + ${units} SHORT`} />
            </div>
            {cta(`Mint ${units} pair${units === 1 ? '' : 's'} · ${usd(units)}`, () => void mint(), '', units > balance && !!wallet.account)}
            {wallet.account && units > balance && <p className="hint down">Not enough USDC. <a className="link" href={FAUCETS.usdc} target="_blank" rel="noreferrer">Get test USDC ↗</a></p>}
          </>
        )}

        {mode === 'redeem' && (
          !settled ? <div className="empty"><b>Redeem opens after settlement</b><span>Claims pay out once the final {what} is settled.</span></div>
          : !position ? <div className="empty"><b>No claims here</b><span>You hold no claims in this market.</span></div>
          : (
            <>
              <div className="rows">
                <Row label={<><Hint term="long">LONG</Hint> held</>} value={position.longUnits} tone="up" />
                <Row label={<><Hint term="short">SHORT</Hint> held</>} value={position.shortUnits} tone="down" />
                <Row label={<Hint term="redeem">Redeemable</Hint>} value={position.valueMicros ? usd(Number(position.valueMicros) / 1e6) : '—'} />
              </div>
              {position.longUnits !== '0' && cta(`Redeem ${position.longUnits} LONG`, () => void redeem('LONG'), 'long')}
              {position.shortUnits !== '0' && cta(`Redeem ${position.shortUnits} SHORT`, () => void redeem('SHORT'), 'short')}
              {position.longUnits === '0' && position.shortUnits === '0' && <div className="empty"><b>Nothing to redeem</b><span>Everything here is already redeemed.</span></div>}
            </>
          )
        )}

        {!open && mode !== 'redeem' && <div className="empty"><b>Trading is closed</b><span>This market is past expiry.</span></div>}
        <TxStatus state={tx.state} />

        {!wallet.account && (
          <ol className="onboard">
            <li>Install MetaMask and connect (Hedera testnet is added for you).</li>
            <li>Get free test <a className="link" href={FAUCETS.hbar} target="_blank" rel="noreferrer">HBAR ↗</a> for gas and test <a className="link" href={FAUCETS.usdc} target="_blank" rel="noreferrer">USDC ↗</a>.</li>
            <li>Pick Long or Short. Each claim pays $0 to $1 in USDC at expiry.</li>
          </ol>
        )}
      </div>
    </aside>
  );
}
