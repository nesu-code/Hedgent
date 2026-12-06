import type { ClaimSide, Market } from '../../lib/api';
import { chipFor } from '../../lib/sides';
import { band, indexValue } from '../../lib/market';
import { fmtBand, fmtLevel, priceOf } from '../../lib/price';

const W = 340;
const H = 132;

/**
 * Payout per claim at expiry vs the final price (index when a market has none), for the selected side.
 * Flat at $0 (or $1) outside the band, linear inside it. The dashed line is the
 * latest price; the dot is where a claim bought at `price` breaks even.
 */
export default function BandPayoff({ market, side, price }: { market: Market; side: ClaimSide; price: number }) {
  const { lower, upper } = band(market);
  const span = upper - lower;
  if (!(span > 0)) return <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Payoff chart unavailable" />;

  const pl = 8, pr = 8, pt = 12, pb = 20;
  const x0 = lower - span * 0.35;
  const x1 = upper + span * 0.35;
  const x = (v: number) => pl + ((v - x0) / (x1 - x0)) * (W - pl - pr);
  const y = (p: number) => pt + (1 - p) * (H - pt - pb);
  const pay = (i: number) => {
    const long = i <= lower ? 0 : i >= upper ? 1 : (i - lower) / span;
    return side === 'LONG' ? long : 1 - long;
  };
  const tone = side === 'LONG' ? 'var(--up)' : 'var(--down)';
  const pts = [x0, lower, upper, x1].map((i) => `${x(i)},${y(pay(i))}`);
  const cost = Math.min(1, Math.max(0, price));
  const be = side === 'LONG' ? lower + cost * span : upper - cost * span;
  const idx = indexValue(market);
  const ends = fmtBand(market);
  const now = priceOf(market) ? 'now' : 'index';

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${chipFor(market, side)} payout from $0 to $1 across the ${ends.lower} to ${ends.upper} band`}>
      <defs>
        <linearGradient id={`bp-${side}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={tone} stopOpacity="0.28" />
          <stop offset="1" stopColor={tone} stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x={x(lower)} y={pt} width={x(upper) - x(lower)} height={H - pt - pb} fill="var(--s3)" opacity="0.55" />
      <line x1={pl} x2={W - pr} y1={y(cost)} y2={y(cost)} stroke="var(--dim)" strokeDasharray="3 4" />
      <polygon points={`${pts.join(' ')} ${x(x1)},${y(0)} ${x(x0)},${y(0)}`} fill={`url(#bp-${side})`} />
      <polyline points={pts.join(' ')} fill="none" stroke={tone} strokeWidth="2" strokeLinejoin="round" />
      {idx !== null && idx >= x0 && idx <= x1 && (
        <line x1={x(idx)} x2={x(idx)} y1={pt} y2={H - pb} stroke="var(--accent)" strokeDasharray="4 3" />
      )}
      {be >= x0 && be <= x1 && <circle cx={x(be)} cy={y(cost)} r="4" fill="var(--bg)" stroke={tone} strokeWidth="2" />}
      <g fontSize="10" fill="var(--dim)" fontFamily="var(--font-num)">
        <text x={x(lower)} y={H - 6} textAnchor="middle">{ends.lower}</text>
        <text x={x(upper)} y={H - 6} textAnchor="middle">{ends.upper}</text>
        <text x={pl} y={y(1) + 3}>$1</text>
        <text x={pl} y={y(0) - 3}>$0</text>
        {idx !== null && idx >= x0 && idx <= x1 && <text x={x(idx) + (x(idx) > W * 0.7 ? -4 : 4)} y={pt + 8} fill="var(--accent)" textAnchor={x(idx) > W * 0.7 ? 'end' : 'start'}>{now} {fmtLevel(market, idx)}</text>}
      </g>
    </svg>
  );
}
