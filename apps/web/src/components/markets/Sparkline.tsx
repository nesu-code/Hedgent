import type { IndexPoint } from '../../lib/api';

const W = 120;
const H = 32;

/** Index history as a tiny line. Renders nothing with fewer than two points: no invented data. */
export default function Sparkline({ points, loading }: { points: IndexPoint[] | undefined; loading: boolean }) {
  if (loading && !points) return <span className="skel spark-skel" aria-label="Loading index history" />;
  if (!points || points.length < 2) return null;
  const values = points.map((p) => Number(p.indexE6) / 1e6);
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const span = max - min || 1;
  const d = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${((i / (values.length - 1)) * W).toFixed(1)} ${(H - 2 - ((v - min) / span) * (H - 4)).toFixed(1)}`).join(' ');
  const first = values[0];
  const last = values[values.length - 1];
  return (
    <svg className={`spark ${last >= first ? 'up' : 'down'}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
      aria-label={`Index history: ${values.length} readings, from ${first.toFixed(2)} to ${last.toFixed(2)}, low ${min.toFixed(2)}, high ${max.toFixed(2)}`}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
