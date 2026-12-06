import type { IndexPoint, PriceInfo } from '../../lib/api';
import { formatPrice, priceFromIndex } from '../../lib/price';

const W = 120;
const H = 32;

/** Index history as a tiny line. Renders nothing with fewer than two points: no invented data. */
export default function Sparkline({ points, loading, price }: { points: IndexPoint[] | undefined; loading: boolean; price?: PriceInfo | null }) {
  if (loading && !points) return <span className="skel spark-skel" aria-label="Loading history" />;
  if (!points || points.length < 2) return null;
  const values = points.map((p) => (price ? priceFromIndex(price, Number(p.indexE6) / 1e6) : Number(p.indexE6) / 1e6));
  const fmt = (v: number) => (price ? formatPrice(price, v) : v.toFixed(2));
  const [min, max] = [Math.min(...values), Math.max(...values)];
  // Never zoom tighter than 1.5% of the price, so tiny feed noise does not look like a crash.
  const span = Math.max(max - min, ((max + min) / 2) * 0.015) || 1;
  const base = (max + min) / 2 - span / 2;
  const d = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${((i / (values.length - 1)) * W).toFixed(1)} ${(H - 2 - ((v - base) / span) * (H - 4)).toFixed(1)}`).join(' ');
  const first = values[0];
  const last = values[values.length - 1];
  return (
    <svg className={`spark ${last >= first ? 'up' : 'down'}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
      aria-label={`${price ? 'Price' : 'Index'} history: ${values.length} readings, from ${fmt(first)} to ${fmt(last)}, low ${fmt(min)}, high ${fmt(max)}`}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
