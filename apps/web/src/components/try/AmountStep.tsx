import { useState } from 'react';
import type { ClaimSide, Market } from '../../lib/api';
import { askPrice, band, bestMultiple, feeNote, fmtMultiple, usd } from '../../lib/market';
import { breakEvenLevel, fmtLevel } from '../../lib/price';
import { MIN_EXPOSURE, bandWidth, payoutAt, protectSize } from '../../lib/protect';
import { sideSubject } from '../../lib/sides';
import { PRESETS } from './tryData';

export interface Plan {
  claims: number;
  cost: number;
  best: number;
  capped: boolean;
  coveredUsd: number;
  breakEven: string;
}

/** The Protect panel's numbers for `exposure` dollars: same sizing and pricing functions, no math of its own. */
export function planFor(market: Market, side: ClaimSide, exposure: number): Plan {
  const sized = protectSize(exposure, bandWidth(market));
  const price = askPrice(market, side) ?? 0;
  return { claims: sized.claims, cost: price * sized.claims, best: sized.claims, capped: sized.capped, coveredUsd: sized.coveredUsd, breakEven: breakEvenLevel(market, side, price) };
}

/** Net result at the end of the band for each side of the line: a flat loss, a ramp, then a flat best case. */
function PayoffMini({ market, side, plan }: { market: Market; side: ClaimSide; plan: Plan }) {
  const { lower, upper } = band(market);
  const pad = (upper - lower) * 0.25;
  const [x0, x1] = [lower - pad, upper + pad];
  const W = 300, H = 110, L = 8, T = 10, B = 16;
  const net = (idx: number) => payoutAt(market, side, idx) * plan.claims - plan.cost;
  const lo = -plan.cost, hi = Math.max(plan.best - plan.cost, 0.01);
  const sx = (x: number) => L + ((x - x0) / (x1 - x0)) * (W - 2 * L);
  const sy = (y: number) => T + (1 - (y - lo) / (hi - lo)) * (H - T - B);
  const xs = [x0, lower, upper, x1];
  const pts = xs.map((x) => `${sx(x).toFixed(1)},${sy(net(x)).toFixed(1)}`).join(' ');
  return (
    <svg className="ty-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Payoff: you lose at most ${usd(plan.cost)} and gain at most ${usd(plan.best - plan.cost)}`}>
      <line x1={L} x2={W - L} y1={sy(0)} y2={sy(0)} className="ty-zero" />
      <polyline points={pts} className="ty-line" fill="none" />
      <text x={L} y={H - 3} className="ty-axis">{fmtLevel(market, lower)}</text>
      <text x={W - L} y={H - 3} className="ty-axis" textAnchor="end">{fmtLevel(market, upper)}</text>
      <text x={W / 2} y={H - 3} className="ty-axis" textAnchor="middle">final price</text>
    </svg>
  );
}

/** Step 3: $10 / $50 / $100 / custom, then the same four numbers the Protect panel shows. */
export default function AmountStep({ market, side, exposure, onChange, onNext }: {
  market: Market;
  side: ClaimSide;
  exposure: number;
  onChange: (v: number) => void;
  onNext: () => void;
}) {
  const [custom, setCustom] = useState(PRESETS.some((p) => p === exposure) ? '' : String(exposure));
  const ok = Number.isFinite(exposure) && exposure >= MIN_EXPOSURE;
  const plan = planFor(market, side, ok ? exposure : MIN_EXPOSURE);
  const { lower, upper } = band(market);
  const fee = feeNote(market);
  return (
    <>
      <div className="ty-amounts" role="group" aria-label="How much to cover">
        {PRESETS.map((p) => (
          <button key={p} type="button" className="ty-amt" aria-pressed={exposure === p && !custom} onClick={() => { setCustom(''); onChange(p); }}>${p}</button>
        ))}
        <label className="ty-custom">
          <span className="num" aria-hidden="true">$</span>
          <input type="number" min={MIN_EXPOSURE} step="1" inputMode="decimal" placeholder="Custom" aria-label="Custom amount in dollars" value={custom} aria-invalid={custom !== '' && !ok}
            onChange={(e) => { setCustom(e.target.value); const v = Number(e.target.value); if (Number.isFinite(v) && v >= MIN_EXPOSURE) onChange(v); }} />
        </label>
      </div>
      <div className="ty-card">
        <div className="ty-stats">
          <div><span>You pay</span><b className="num" title={fee}>{usd(plan.cost)}</b></div>
          <div><span>Best case</span><b className="num up">+{usd(plan.best - plan.cost)}</b><em className="num">{fmtMultiple(bestMultiple(plan.cost / plan.claims))}</em></div>
          <div><span>Worst case</span><b className="num down">-{usd(plan.cost)}</b></div>
          <div><span>Break-even</span><b className="num">{plan.breakEven}</b></div>
        </div>
        <PayoffMini market={market} side={side} plan={plan} />
        <p className="ty-line1">
          If {sideSubject(market)} ends {side === 'LONG' ? 'above' : 'below'} {fmtLevel(market, side === 'LONG' ? upper : lower)} you get {usd(plan.best)}.
          {plan.capped && ` One purchase covers $${plan.coveredUsd.toLocaleString('en-US')}.`}
        </p>
      </div>
      <button type="button" className="t-btn acc ty-next" disabled={!ok} onClick={onNext}>Continue</button>
    </>
  );
}
