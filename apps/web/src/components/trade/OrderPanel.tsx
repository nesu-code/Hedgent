import { useEffect, useState } from 'react';
import type { Address, Hash } from 'viem';
import { useTx } from '../../hooks/useTx';
import { publicClient, type Wallet } from '../../hooks/useWallet';
import { requestQuote, type ClaimSide, type Market, type Positions } from '../../lib/api';
import { ERC20_ABI, FAUCETS, MARKET_ABI, USDC } from '../../lib/chain';
import { band, breakEvenIndex, claimPrice, SPREAD, usd } from '../../lib/market';
import TxStatus from './TxStatus';

type Mode = 'trade' | 'mint' | 'redeem';
type Position = Positions['positions'][number];
const SIDE_INDEX: Record<ClaimSide, number> = { LONG: 0, SHORT: 1 };
const PRESETS = [1, 5, 10];

function Row({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="px-row">
      <span>{label}</span>
      <span className={tone ? `px-${tone}` : undefined}>{value}</span>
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

  useEffect(() => setMode(settled ? 'redeem' : 'trade'), [market.address, settled]);

  const client = wallet.walletClient;
  const ready = !!client && !wallet.wrongChain;
  const fair = claimPrice(market, side) ?? 0;
  const estPrice = Math.min(1, fair * (1 + SPREAD));
  const cost = estPrice * units;
  const balance = usdcMicros ? Number(usdcMicros) / 1e6 : 0;
  const { lower, upper } = band(market);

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
    <div className="px-field">
      <label htmlFor="px-units">Size (claims)</label>
      <div className="px-stepper">
        <button type="button" aria-label="Decrease size" onClick={() => setUnits((u) => Math.max(1, u - 1))}>−</button>
        <input id="px-units" type="number" min={1} max={10} inputMode="numeric" value={units}
          onChange={(e) => setUnits(Math.min(10, Math.max(1, Math.floor(Number(e.target.value) || 1))))} />
        <button type="button" aria-label="Increase size" onClick={() => setUnits((u) => Math.min(10, u + 1))}>+</button>
      </div>
      <div className="px-presets">
        {PRESETS.map((p) => (
          <button key={p} type="button" className={units === p ? 'is-active' : ''} onClick={() => setUnits(p)}>{p}</button>
        ))}
      </div>
    </div>
  );

  const cta = (label: string, onClick: () => void, extraClass = '', disabled = false) => {
    if (!wallet.account) return <button type="button" className="px-btn px-btn--primary px-cta" onClick={() => void wallet.connect()}>Connect wallet</button>;
    if (wallet.wrongChain) return <button type="button" className="px-btn px-btn--warn px-cta" onClick={() => void wallet.switchChain()}>Switch to Hedera testnet</button>;
    return <button type="button" className={`px-btn px-cta ${extraClass}`} disabled={!ready || tx.busy || disabled} onClick={onClick}>{tx.busy ? 'Confirm in wallet…' : label}</button>;
  };

  return (
    <aside className="px-order" aria-label="Order">
      <div className="px-modes" role="tablist">
        {modes.map((m) => (
          <button key={m.id} type="button" role="tab" aria-selected={mode === m.id} disabled={!m.enabled}
            className={mode === m.id ? 'is-active' : ''} onClick={() => setMode(m.id)}>{m.label}</button>
        ))}
      </div>

      {mode === 'trade' && open && (
        <>
          <div className="px-sides" role="group" aria-label="Side">
            <button type="button" aria-pressed={side === 'LONG'} className={`px-side px-side--long${side === 'LONG' ? ' is-active' : ''}`} onClick={() => setSide('LONG')}>
              Long <small>{usd(claimPrice(market, 'LONG') ?? 0, 3)}</small>
            </button>
            <button type="button" aria-pressed={side === 'SHORT'} className={`px-side px-side--short${side === 'SHORT' ? ' is-active' : ''}`} onClick={() => setSide('SHORT')}>
              Short <small>{usd(claimPrice(market, 'SHORT') ?? 0, 3)}</small>
            </button>
          </div>
          <p className="px-hint">{side === 'LONG' ? 'Profits if the index rises. Hedge rising compute bills.' : 'Profits if the index falls. Bet on cheaper compute.'}</p>
          {unitsInput}
          <div className="px-summary">
            <Row label="Est. price" value={`${usd(estPrice, 3)} / claim`} />
            <Row label="You pay" value={usd(cost)} />
            <Row label="Max payout" value={`${usd(units)} if index ${side === 'LONG' ? `≥ ${upper}` : `≤ ${lower}`}`} />
            <Row label="Max profit" value={usd(units - cost)} tone={side === 'LONG' ? 'up' : 'down'} />
            <Row label="Break-even index" value={breakEvenIndex(market, side, estPrice).toFixed(2)} />
            <Row label="Leverage · Liquidation" value="None · Never" />
          </div>
          {cta(`${side === 'LONG' ? 'Buy Long' : 'Buy Short'} · ${usd(cost)}`, () => void buy(), side === 'LONG' ? 'px-btn--long' : 'px-btn--short', cost > balance && !!wallet.account)}
          {wallet.account && cost > balance && <p className="px-hint px-warn">Not enough USDC. <a href={FAUCETS.usdc} target="_blank" rel="noreferrer">Get test USDC ↗</a></p>}
        </>
      )}

      {mode === 'mint' && open && (
        <>
          <p className="px-hint">Lock $1 per pair, get 1 LONG + 1 SHORT. A pair always redeems for exactly $1, so you can sell one side and keep the other.</p>
          {unitsInput}
          <div className="px-summary">
            <Row label="You pay" value={usd(units)} />
            <Row label="You get" value={`${units} LONG + ${units} SHORT`} />
          </div>
          {cta(`Mint ${units} pair${units === 1 ? '' : 's'} · ${usd(units)}`, () => void mint(), 'px-btn--primary', units > balance && !!wallet.account)}
        </>
      )}

      {mode === 'redeem' && (
        !settled ? <p className="px-hint">Redeem opens after settlement.</p>
        : !position ? <p className="px-hint">You hold no claims in this market.</p>
        : (
          <>
            <div className="px-summary">
              <Row label="LONG held" value={position.longUnits} tone="up" />
              <Row label="SHORT held" value={position.shortUnits} tone="down" />
              <Row label="Redeemable" value={position.valueMicros ? usd(Number(position.valueMicros) / 1e6) : '—'} />
            </div>
            {position.longUnits !== '0' && cta(`Redeem ${position.longUnits} LONG`, () => void redeem('LONG'), 'px-btn--long')}
            {position.shortUnits !== '0' && cta(`Redeem ${position.shortUnits} SHORT`, () => void redeem('SHORT'), 'px-btn--short')}
          </>
        )
      )}

      {!open && mode !== 'redeem' && <p className="px-hint">Trading is closed for this market.</p>}
      <TxStatus state={tx.state} />

      {!wallet.account && (
        <ol className="px-onboard">
          <li>Install MetaMask and connect (Hedera testnet is added for you).</li>
          <li>Get free test <a href={FAUCETS.hbar} target="_blank" rel="noreferrer">HBAR ↗</a> for gas and test <a href={FAUCETS.usdc} target="_blank" rel="noreferrer">USDC ↗</a>.</li>
          <li>Pick Long or Short. Each claim pays $0–$1 in USDC at expiry.</li>
        </ol>
      )}
    </aside>
  );
}
