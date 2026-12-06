import { useEffect, useState, type ReactNode } from 'react';
import type { Address, Hash } from 'viem';
import { useTx } from '../../hooks/useTx';
import { publicClient, type Wallet } from '../../hooks/useWallet';
import { useNow } from '../../hooks/useClock';
import { requestQuote, type ClaimSide, type Market, type Positions, type QuoteResponse } from '../../lib/api';
import { ERC20_ABI, FAUCETS, MARKET_ABI, MARKET_ABI_V2, accountUrl, txUrl, USDC } from '../../lib/chain';
import { shortId } from '../../lib/format';
import { askPrice, band, claimPrice, feeNote, fmtMultiple, isLongShot, isThreshold, SPREAD, usd } from '../../lib/market';
import { breakEvenLevel, fmtLevel, payoutSentence, priceOf } from '../../lib/price';
import { bandWidth, DEFAULT_EXPOSURE, MAX_QUOTE_UNITS, MIN_EXPOSURE, protectSize, payoutRows, winSize } from '../../lib/protect';
import { chipFor, sideLabels, sideSubject, sideSubtitle } from '../../lib/sides';
import { useToast } from '../app/Toasts';
import { Hint, InfoTip } from '../ui/Hint';
import BandPayoff from './BandPayoff';
import TxStatus from './TxStatus';

type Mode = 'trade' | 'mint' | 'redeem';
type Position = Positions['positions'][number];
const SIDE_INDEX: Record<ClaimSide, number> = { LONG: 0, SHORT: 1 };
const PRESETS = [1, 5, 10];
const EXPOSURE_PRESETS = [10, 50, 100];
const WIN_PRESETS = [10, 50, 100, 500];

/** Total a quote costs the taker: the price plus the v3 protocol fee when the server reports one. */
const allIn = (res: { totalMicros: string; totalWithFeeMicros?: string }) => BigInt(res.totalWithFeeMicros ?? res.totalMicros);

function Row({ label, value, tone, title }: { label: ReactNode; value: string; tone?: string; title?: string }) {
  return (
    <div>
      <span>{label}</span>
      <span className={tone} title={title}>{value}</span>
    </div>
  );
}

export default function OrderPanel({ market, wallet, initialSide = 'LONG', position, usdcMicros, onDone }: {
  market: Market;
  wallet: Wallet;
  initialSide?: ClaimSide;
  position: Position | undefined;
  usdcMicros: string | undefined;
  onDone: () => void;
}) {
  const settled = market.status === 'settled';
  const open = market.status === 'open';
  const [mode, setMode] = useState<Mode>(settled ? 'redeem' : 'trade');
  const [side, setSide] = useState<ClaimSide>(initialSide);
  const [units, setUnits] = useState(1);
  const [advanced, setAdvanced] = useState(false);
  const [exposure, setExposure] = useState(String(DEFAULT_EXPOSURE));
  // "cover": dollars of exposure to protect. "win": the best-case payout you want (each claim pays at most $1).
  const [by, setBy] = useState<'cover' | 'win'>('cover');
  const [quote, setQuote] = useState<{ key: string; res: QuoteResponse; allowed: boolean } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const now = useNow();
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
  // The all-in price per claim: spread plus, on v3 markets, the taker protocol fee.
  const estPrice = askPrice(market, side) ?? 0;
  const feeTip = feeNote(market);
  const cost = estPrice * units;
  const balance = usdcMicros ? Number(usdcMicros) / 1e6 : 0;
  const { lower, upper } = band(market);
  const price = priceOf(market);
  const what = price ? 'price' : 'level';
  const labels = sideLabels(market);

  // Protect flow: dollars of exposure -> claims (see lib/protect.ts), priced by one signed quote.
  const exposureUsd = Number(exposure);
  const exposureOk = Number.isFinite(exposureUsd) && exposureUsd >= MIN_EXPOSURE;
  const width = bandWidth(market);
  const sized = (by === 'win' ? winSize : protectSize)(exposureOk ? exposureUsd : DEFAULT_EXPOSURE, width);
  const claims = sized.claims;
  const quoteKey = `${market.address}:${side}:${claims}:${wallet.account ?? ''}`;
  const live = quote && quote.key === quoteKey && Number(quote.res.quote.validUntil) > now ? quote : null;
  const quoteExpired = !!quote && quote.key === quoteKey && !live;
  const protectCost = live ? Number(allIn(live.res)) / 1e6 : estPrice * claims;
  const step: 'quote' | 'approve' | 'fill' = !live ? 'quote' : !live.allowed ? 'approve' : 'fill';
  const rows = payoutRows(market, side, claims);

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
    if (!(await ensureAllowance(USDC, allIn(quote), 'Approve USDC'))) return;
    await fillQuote(quote, units);
  }

  /** Fill a signed quote: the same contract call for the advanced form and the Protect flow. */
  async function fillQuote(res: QuoteResponse, n: number) {
    if (!client) return;
    const q = res.quote;
    // v3 adds the taker fee on top of the quote; the fill cap and the approval cover price plus fee.
    const total = allIn(res);
    // The tuple is exactly what the maker signed. A book quote can be larger than the order, so fill the
    // size asked for, never the quote's maxUnits (the total was priced for n claims).
    const terms = {
      side: SIDE_INDEX[q.side], maxUnits: BigInt(q.maxUnits), unitPriceMicros: BigInt(q.unitPriceMicros),
      validUntil: BigInt(q.validUntil), nonce: BigInt(q.nonce), taker: q.taker,
    };
    const label = `Buy ${n} ${chipFor(market, side)} @ ${usd(Number(q.unitPriceMicros) / 1e6, 3)}`;
    if ((market.version ?? 1) >= 2) {
      // v2/v3: the fill pays and takes claims from the quote's own maker, so it must be named.
      if (!q.maker) { await tx.run('Get quote', () => Promise.reject(new Error('quote has no maker'))); return; }
      const maker = q.maker;
      await finish(label, () => client.writeContract({
        address: market.address, abi: MARKET_ABI_V2, functionName: 'fill',
        args: [{ ...terms, maker }, q.signature, BigInt(n), total],
      }));
      return;
    }
    await finish(label, () => client.writeContract({
      address: market.address, abi: MARKET_ABI, functionName: 'fill',
      args: [terms, q.signature, BigInt(n), total],
    }));
  }

  async function getQuote() {
    if (!wallet.account || !exposureOk) return;
    setQuoting(true);
    try {
      const res = await requestQuote({ market: market.address, side, units: claims, taker: wallet.account });
      const allowance = await publicClient.readContract({ address: USDC, abi: ERC20_ABI, functionName: 'allowance', args: [wallet.account, market.address] });
      setQuote({ key: quoteKey, res, allowed: allowance >= allIn(res) });
    } catch (err) {
      await tx.run('Get quote', () => Promise.reject(err));
    } finally {
      setQuoting(false);
    }
  }

  async function approveUsdc() {
    if (!live) return;
    if (await ensureAllowance(USDC, allIn(live.res), 'Approve USDC')) setQuote({ ...live, allowed: true });
  }

  async function confirmPurchase() {
    if (!live) return;
    await fillQuote(live.res, claims);
    setQuote(null);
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
    if (!(await ensureAllowance(token, held, `Approve ${chipFor(market, which)}`))) return;
    await finish(`Redeem ${held} ${chipFor(market, which)}`, () => client.writeContract({ address: market.address, abi: MARKET_ABI, functionName: 'redeem', args: [SIDE_INDEX[which], held] }));
  }

  const modes: { id: Mode; label: string; enabled: boolean }[] = [
    { id: 'trade', label: 'Trade', enabled: open },
    { id: 'mint', label: 'Both sides', enabled: open },
    { id: 'redeem', label: 'Collect', enabled: settled },
  ];

  const unitsInput = (
    <div className="field">
      <div className="field-top"><label htmlFor="px-units">Size (<Hint term="claim">claims</Hint>)</label><span className="num">max {MAX_QUOTE_UNITS}</span></div>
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

  const cta = (label: string, onClick: () => void, extraClass = '', disabled = false, connectLabel = 'Connect wallet') => {
    if (!wallet.account) return <button type="button" className="cta" onClick={() => void wallet.connect()}>{wallet.hasProvider ? connectLabel : 'Install MetaMask'}</button>;
    if (wallet.wrongChain) return <button type="button" className="cta warn" onClick={() => void wallet.switchChain()}>Switch to Hedera testnet</button>;
    return <button type="button" className={`cta ${extraClass}`} disabled={!ready || tx.busy || disabled} onClick={onClick}>{tx.busy ? 'Confirm in wallet…' : quoting ? 'Getting your price…' : label}</button>;
  };

  const safety = <p className="note">Test tokens. You can never lose more than you pay. No liquidation.<InfoTip term="collateral" /></p>;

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
            <div className="adv-row">
              <button type="button" className="adv-toggle" aria-pressed={advanced} onClick={() => setAdvanced((v) => !v)}>
                Choose exact claims (advanced)
              </button>
            </div>
            {advanced ? (
              <>
              <div className="t-side" role="group" aria-label="Side">
                <button type="button" aria-pressed={side === 'LONG'} className="l" onClick={() => setSide('LONG')}>
                  {isThreshold(market) ? 'Yes' : 'Up'} <span className="num">{usd(claimPrice(market, 'LONG') ?? 0, 3)}</span>
                </button>
                <button type="button" aria-pressed={side === 'SHORT'} className="s" onClick={() => setSide('SHORT')}>
                  {isThreshold(market) ? 'No' : 'Down'} <span className="num">{usd(claimPrice(market, 'SHORT') ?? 0, 3)}</span>
                </button>
              </div>
              <p className="hint">{payoutSentence(market, side)}<InfoTip term={side === 'LONG' ? 'long' : 'short'} /></p>
              {unitsInput}
              <div className="levels">
                <div className="lvl floor"><span><Hint term="maxLoss">Max loss</Hint></span><b className="num" title={feeTip}>{usd(cost)}</b><em>paid up front</em></div>
                <div className="lvl cap"><span><Hint term="maxPayout">Max payout</Hint></span><b className="num">{usd(units)}</b><em>{what} {side === 'LONG' ? `≥ ${fmtLevel(market, upper)}` : `≤ ${fmtLevel(market, lower)}`}</em></div>
              </div>
              <div className="t-payoff"><BandPayoff market={market} side={side} price={estPrice} /></div>
              <p className="hint">Payout per claim at <Hint term="expiry">expiry</Hint>, by final <Hint term={price ? 'price' : 'index'}>{what}</Hint>. Orange dashed line: the latest reading. Dot: <Hint term="breakEven">break-even</Hint>.</p>
              <div className="rows">
                <Row label={<Hint term="quote">Est. price / claim</Hint>} value={usd(estPrice, 3)} />
                <Row label={<Hint term="spread">Fee included</Hint>} value={`~${SPREAD * 100}% of the price${market.feeBps ? ` + ${market.feeBps / 100}% protocol fee` : ''}`} title={feeTip} />
                <Row label="You pay" value={usd(cost)} title={feeTip} />
                <Row label={<Hint term="maxProfit">Max profit</Hint>} value={usd(units - cost)} tone={side === 'LONG' ? 'up' : 'down'} />
                <Row label={<Hint term="breakEven">Break-even {what}</Hint>} value={breakEvenLevel(market, side, estPrice)} />
                <Row label={<Hint term="leverage">Leverage · Liquidation</Hint>} value="None · Never" />
              </div>
              {cta(`Buy ${chipFor(market, side)} · ${usd(cost)}`, () => void buy(), side === 'LONG' ? 'long' : 'short', cost > balance && !!wallet.account)}
              {wallet.account && cost > balance && <p className="hint down">Not enough USDC. <a className="link" href={FAUCETS.usdc} target="_blank" rel="noreferrer">Get test USDC ↗</a></p>}
              </>
            ) : (
              <>
                <div className="protect-q" id="pq-worry">Protect against...</div>
                <div className="protect-pick two" role="group" aria-labelledby="pq-worry">
                  {(['LONG', 'SHORT'] as const).map((sd) => (
                    <button key={sd} type="button" className={sd === 'LONG' ? 'l' : 's'} aria-pressed={side === sd} onClick={() => setSide(sd)}>
                      <b>{labels[sd]}</b>
                      {sideSubtitle(market, sd) && <small className="mk-sub">{sideSubtitle(market, sd)}</small>}
                      <span>{sideExample(market, sd)}</span>
                    </button>
                  ))}
                </div>

                <div className="field">
                  <div className="quick" role="group" aria-label="How to size">
                    <button type="button" aria-pressed={by === 'cover'} onClick={() => { setBy('cover'); setExposure(String(DEFAULT_EXPOSURE)); }}>Cover a position</button>
                    <button type="button" aria-pressed={by === 'win'} onClick={() => { setBy('win'); setExposure('100'); }}>Win up to</button>
                  </div>
                  <div className="field-top"><label htmlFor="px-exposure">{by === 'win' ? 'How much do you want to win at best?' : 'How much do you want to cover?'}</label></div>
                  <div className="quick" role="group" aria-label="Amount presets">
                    {(by === 'win' ? WIN_PRESETS : EXPOSURE_PRESETS).map((p) => (
                      <button key={p} type="button" aria-pressed={exposureOk && exposureUsd === p} onClick={() => setExposure(String(p))}>${p}</button>
                    ))}
                  </div>
                  <div className="inp">
                    <span className="num" aria-hidden="true">$</span>
                    <input id="px-exposure" type="number" min={MIN_EXPOSURE} step="1" inputMode="decimal" value={exposure}
                      aria-invalid={!exposureOk} onChange={(e) => setExposure(e.target.value)} />
                  </div>
                  {!exposureOk && <p className="hint down">Enter at least ${MIN_EXPOSURE}.</p>}
                  {exposureOk && sized.capped && <p className="hint">{by === 'win' ? `One purchase can win up to ${usd(sized.claims)}. Buy again for more.` : `One purchase covers $${sized.coveredUsd.toLocaleString('en-US')} of your $${exposureUsd.toLocaleString('en-US')}. Buy again for the rest.`}</p>}
                </div>

                <div className="protect-card">
                  <p className="protect-line">
                    You pay {usd(protectCost)}. If {sideSubject(market)} ends {side === 'LONG' ? 'above' : 'below'} {fmtLevel(market, side === 'LONG' ? upper : lower)} you get {usd(claims)}.
                  </p>
                  <div className="protect-stats">
                    <div><span><Hint term="spread">You pay</Hint></span><b className="num" title={feeTip}>{usd(protectCost)}</b></div>
                    <div><span>Best case you get</span><b className="num up">{usd(claims)}</b><em className="num">{fmtMultiple(claims / protectCost)}</em>{isLongShot(protectCost / claims) && <span className="chip mk-longshot">Long shot</span>}</div>
                    <div><span>Worst case you lose</span><b className="num down">{usd(protectCost)}</b></div>
                  </div>
                  <p className="hint"><Hint term="breakEven">Break-even</Hint>: {sideSubject(market)} at {breakEvenLevel(market, side, protectCost / claims)}</p>
                </div>

                <details className="protect-more">
                  <summary>See payout at other prices</summary>
                  <table className="tbl num protect-tbl">
                    <thead><tr><th>If the final {what} is…</th><th>you receive</th></tr></thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.key}><td>{r.level} <span className="dim">{r.note}</span></td><td>{r.receive}</td></tr>
                      ))}
                    </tbody>
                  </table>
                  {(market.version ?? 1) >= 2 && live?.res.quote.maker && (
                    <p className="hint">Quoted by <a className="link num" href={accountUrl(live.res.quote.maker)} target="_blank" rel="noreferrer">{shortId(live.res.quote.maker)}</a> (market maker).</p>
                  )}
                </details>
                {live && <p className="hint">Price locked for {Math.max(0, Number(live.res.quote.validUntil) - now)}s.</p>}
                {quoteExpired && <p className="hint down">That price expired. Tap again to get a new one.</p>}

                {!wallet.account ? cta('', () => undefined, '', false, 'Connect wallet to protect')
                  : wallet.wrongChain ? cta('', () => undefined)
                  : protectCost > balance ? <a className="cta" href={FAUCETS.usdc} target="_blank" rel="noreferrer">Get test USDC to protect</a>
                  : cta(
                    step === 'quote' ? by === 'win' ? `Win up to ${usd(claims)}` : `Protect ${usd(sized.capped ? sized.coveredUsd : exposureOk ? exposureUsd : DEFAULT_EXPOSURE)}` : step === 'approve' ? 'Approve USDC' : `Confirm and pay ${usd(protectCost)}`,
                    () => void (step === 'quote' ? getQuote() : step === 'approve' ? approveUsdc() : confirmPurchase()),
                    '',
                    !exposureOk || quoting,
                  )}
              </>
            )}
            {safety}
          </>
        )}

        {mode === 'mint' && open && (
          <>
            <p className="hint">Pay $1, get both sides: 1 "goes up" claim and 1 "goes down" claim. Together they are always worth exactly $1, so you can sell one side and keep the other.<InfoTip term="pairRule" /></p>
            {unitsInput}
            <div className="rows">
              <Row label="You pay" value={usd(units)} />
              <Row label="You get" value={`${units} up + ${units} down`} />
            </div>
            {cta(`Get both sides · ${usd(units)}`, () => void mint(), '', units > balance && !!wallet.account)}
            {wallet.account && units > balance && <p className="hint down">Not enough USDC. <a className="link" href={FAUCETS.usdc} target="_blank" rel="noreferrer">Get test USDC ↗</a></p>}
          </>
        )}

        {mode === 'redeem' && (
          !settled ? <div className="empty"><b>Collect opens after the market ends</b><span>Claims pay out once the final {what} is settled.</span></div>
          : !position ? <div className="empty"><b>No claims here</b><span>You hold no claims in this market.</span></div>
          : (
            <>
              <div className="rows">
                <Row label={<><Hint term="long">Rises</Hint> held</>} value={position.longUnits} tone="up" />
                <Row label={<><Hint term="short">Falls</Hint> held</>} value={position.shortUnits} tone="down" />
                <Row label={<Hint term="redeem">Redeemable</Hint>} value={position.valueMicros ? usd(Number(position.valueMicros) / 1e6) : '—'} />
              </div>
              {position.longUnits !== '0' && cta(`Redeem ${position.longUnits} Rises`, () => void redeem('LONG'), 'long')}
              {position.shortUnits !== '0' && cta(`Redeem ${position.shortUnits} Falls`, () => void redeem('SHORT'), 'short')}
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
            <li>Pick Price rises or Price falls. Each claim pays $0 to $1 in USDC at expiry.</li>
          </ol>
        )}
      </div>
    </aside>
  );
}

/** One concrete reason to pick a side, matched to what the market tracks. */
function sideExample(market: Market, side: 'LONG' | 'SHORT'): string {
  const kind = market.underlying?.kind;
  if (kind === 'gpu') return side === 'LONG' ? 'e.g. you rent GPUs' : 'e.g. you rent GPUs out';
  if (kind === 'polymarket') return side === 'LONG' ? 'e.g. you hold NO' : 'e.g. you hold YES';
  if (kind === 'usdt-usd') return side === 'LONG' ? 'e.g. you owe USDT' : 'e.g. you hold USDT';
  if (kind === 'usd-idr') return side === 'LONG' ? 'e.g. you pay USD bills like Claude or cloud' : 'e.g. you earn in USD';
  if (kind === 'usdc-usd') return side === 'LONG' ? 'e.g. you owe USDC' : 'e.g. you hold USDC and fear a depeg';
  if (kind === 'ai-cost-blend') return side === 'LONG' ? 'e.g. you pay for AI compute' : 'e.g. you sell AI compute';
  return side === 'LONG' ? 'e.g. you plan to buy it' : 'e.g. you hold it';
}
