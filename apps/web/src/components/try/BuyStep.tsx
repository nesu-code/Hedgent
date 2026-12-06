import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ClaimSide, Market } from '../../lib/api';
import { requestQuote } from '../../lib/api';
import { txUrl, FAUCETS } from '../../lib/chain';
import { usd } from '../../lib/market';
import { useWallet, type Wallet } from '../../hooks/useWallet';
import { isDemoError, useDemoMode } from './demoAdapter';
import Icon from './Icon';
import type { Plan } from './AmountStep';
import { RECORDED_APPROVAL, RECORDED_FILL } from './tryData';

const RECEIPT_MS = 700;
/** A quote is only a price check here: it is signed for this throwaway taker and never submitted anywhere. */
const PROBE_TAKER = '0x000000000000000000000000000000000000dEaD';

type Probe = { state: 'loading' | 'offline' | 'demo' } | { state: 'note'; text: string } | { state: 'live'; total: number };

function useLivePrice(market: Market, side: ClaimSide, claims: number, taker: string | null): Probe {
  const [probe, setProbe] = useState<Probe>({ state: 'loading' });
  useEffect(() => {
    let live = true;
    setProbe({ state: 'loading' });
    requestQuote({ market: market.address, side, units: claims, taker: taker ?? PROBE_TAKER })
      .then((r) => live && setProbe({ state: 'live', total: Number(r.totalWithFeeMicros ?? r.totalMicros) / 1e6 }))
      .catch((err: unknown) => live && setProbe(isDemoError(err) ? { state: 'demo' } : err instanceof Error && !(err instanceof TypeError) && !(err instanceof SyntaxError) ? { state: 'note', text: err.message } : { state: 'offline' }));
    return () => { live = false; };
  }, [market.address, side, claims, taker]);
  return probe;
}

function Simulation({ plan, price }: { plan: Plan; price: number }) {
  const [shown, setShown] = useState(0);
  const [running, setRunning] = useState(false);
  const lines = [
    'Quote signed by the maker',
    `You pay ${usd(price)} in test USDC`,
    'Claims minted to you',
    `Payout at expiry: ${usd(plan.best)} at best`,
  ];
  useEffect(() => {
    if (!running) return;
    if (shown >= lines.length) { setRunning(false); return; }
    const t = window.setTimeout(() => setShown((n) => n + 1), RECEIPT_MS);
    return () => window.clearTimeout(t);
  }, [running, shown, lines.length]);
  const play = () => { setShown(0); setRunning(true); };
  return (
    <div className="ty-mode">
      <h3><Icon name="play" /> Without a wallet <span className="ty-tag sim">Simulation</span></h3>
      <button type="button" className="t-btn acc" onClick={play} disabled={running}>{shown ? 'Replay simulation' : 'Play simulation'}</button>
      <ol className="ty-receipt" aria-live="polite" aria-label="Simulated receipt">
        {lines.map((l, i) => <li key={l} className={i < shown ? 'on' : ''}><Icon name="check" size={14} />{l}</li>)}
      </ol>
      <p className="ty-fine">Nothing is sent. Test numbers only.</p>
      <p className="ty-real">
        A real one:{' '}
        <a className="link" href={txUrl(RECORDED_FILL)} target="_blank" rel="noreferrer">agent order<span className="ty-sr"> (opens in a new tab)</span> ↗</a>
        {' · '}
        <a className="link" href={txUrl(RECORDED_APPROVAL)} target="_blank" rel="noreferrer">human-approved fill<span className="ty-sr"> (opens in a new tab)</span> ↗</a>
      </p>
    </div>
  );
}

function RealMode({ market, side, probe, wallet }: { market: Market; side: ClaimSide; probe: Probe; wallet: Wallet }) {
  const demo = useDemoMode();
  return (
    <div className="ty-mode">
      <h3><Icon name="wallet" /> With a wallet <span className="ty-tag real">Real, testnet</span></h3>
      <div className="ty-chips" role="group" aria-label="What you need">
        <a className="ty-chip" href={FAUCETS.hbar} target="_blank" rel="noreferrer"><Icon name="drop" size={16} />1 Test HBAR<span className="ty-sr"> (opens in a new tab)</span></a>
        <a className="ty-chip" href={FAUCETS.usdc} target="_blank" rel="noreferrer"><Icon name="usdc" size={16} />2 Test USDC<span className="ty-sr"> (opens in a new tab)</span></a>
        <button type="button" className="ty-chip" onClick={() => void (wallet.account ? wallet.switchChain() : wallet.connect())}><Icon name="network" size={16} />3 {wallet.account ? 'Switch network' : 'Connect wallet'}</button>
      </div>
      {wallet.error && <p className="ty-fine" role="alert">{wallet.error}</p>}
      <Link className="t-btn acc" to={`/app?market=${market.address}&side=${side}`}>Buy for real</Link>
      <p className="ty-fine" role="status">
        {probe.state === 'live' ? `Live maker price: ${usd(probe.total)}.`
          : probe.state === 'note' ? probe.text
          : probe.state === 'loading' ? 'Checking the live price...'
          : demo || probe.state === 'demo' ? 'Showing recorded data: live buying is off.' : 'The live server is not answering. Try the simulation.'}
      </p>
    </div>
  );
}

/** Step 4: a no-wallet simulation next to the real, wallet-backed path. */
export default function BuyStep({ market, side, plan, onNext }: { market: Market; side: ClaimSide; plan: Plan; onNext: () => void }) {
  const wallet = useWallet();
  const probe = useLivePrice(market, side, plan.claims, wallet.account);
  const price = probe.state === 'live' ? probe.total : plan.cost;
  return (
    <>
      <div className="ty-modes">
        <Simulation plan={plan} price={price} />
        <RealMode market={market} side={side} probe={probe} wallet={wallet} />
      </div>
      <button type="button" className="t-btn acc ty-next" onClick={onNext}>Next: watch an AI agent do it</button>
    </>
  );
}
