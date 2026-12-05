// Original editorial payoff plot: complementary LONG and SHORT payout lines
// crossing inside a fixed settlement band. Illustrative only — no real data.
export default function MarketIllustration() {
  return (
    <figure className="market-illustration" aria-labelledby="mi-title">
      <svg viewBox="0 0 560 420" role="img" aria-labelledby="mi-title" aria-describedby="mi-desc">
        <title id="mi-title">Illustrative hedge payoff diagram</title>
        <desc id="mi-desc">
          A stylized chart showing a dashed LONG payout line rising and a solid SHORT payout line
          falling. The lines cross inside a shaded vertical band marking the fixed settlement
          range, and both payouts flatten outside the band. Not based on real market data.
        </desc>

        {/* corner registration marks */}
        <g stroke="var(--accent)" strokeWidth="1.5" fill="none" className="corner-marks">
          <path d="M4 22 V4 H22" />
          <path d="M538 4 H556 V22" />
          <path d="M556 398 V416 H538" />
          <path d="M22 416 H4 V398" />
        </g>
        {/* crosshair center marks */}
        <g stroke="var(--paper)" strokeWidth="1" opacity="0.5">
          <path d="M274 210 h12 M280 204 v12" />
        </g>

        {/* hairline grid */}
        <g stroke="var(--line)" strokeWidth="0.5" opacity="0.6">
          {[90, 140, 190, 240, 290, 340].map((y) => (
            <line key={y} x1="48" y1={y} x2="512" y2={y} />
          ))}
          {[108, 168, 228, 288, 348, 408, 468].map((x) => (
            <line key={x} x1={x} y1="60" x2={x} y2="366" />
          ))}
        </g>

        {/* fixed settlement band */}
        <rect x="228" y="60" width="120" height="306" fill="var(--accent)" opacity="0.08" />
        <rect x="228" y="60" width="120" height="306" fill="none" stroke="var(--accent)" strokeWidth="1" strokeDasharray="3 4" />
        <text x="288" y="52" textAnchor="middle" className="mi-label-accent">FIXED SETTLEMENT BAND</text>

        {/* axes */}
        <g stroke="var(--paper)" strokeWidth="1" opacity="0.7">
          <line x1="48" y1="366" x2="512" y2="366" />
          <line x1="48" y1="366" x2="48" y2="60" />
        </g>
        {/* ruler ticks */}
        <g stroke="var(--paper)" strokeWidth="1" opacity="0.45">
          {[108, 168, 228, 288, 348, 408, 468].map((x) => (
            <line key={x} x1={x} y1="366" x2={x} y2="372" />
          ))}
          {[90, 140, 190, 240, 290, 340].map((y) => (
            <line key={y} x1="42" y1={y} x2="48" y2={y} />
          ))}
        </g>
        <text x="500" y="384" textAnchor="end" className="mi-label">COST BENCHMARK AT EXPIRY</text>
        <text x="40" y="76" textAnchor="end" className="mi-label" transform="rotate(-90 40 76)">PAYOUT</text>

        {/* LONG payout: rises with cost */}
        <path d="M60 324 H228 L348 100 H500" fill="none" stroke="var(--accent)" strokeWidth="2" strokeDasharray="7 5" />
        {/* SHORT payout: falls with cost */}
        <path d="M60 100 H228 L348 324 H500" fill="none" stroke="var(--paper)" strokeWidth="2" />

        {/* crossing point annotation */}
        <circle cx="288" cy="212" r="3.5" fill="var(--accent)" />
        <line x1="288" y1="212" x2="380" y2="150" stroke="var(--accent)" strokeWidth="0.75" strokeDasharray="2 3" />
        <text x="384" y="142" className="mi-label-accent">CROSSOVER POINT</text>

        {/* legend */}
        <g className="mi-legend">
          <line x1="60" y1="396" x2="88" y2="396" stroke="var(--accent)" strokeWidth="2" strokeDasharray="7 5" />
          <text x="94" y="400" className="mi-label">LONG / HIGHER COSTS</text>
          <line x1="300" y1="396" x2="328" y2="396" stroke="var(--paper)" strokeWidth="2" />
          <text x="334" y="400" className="mi-label">SHORT / LOWER COSTS</text>
        </g>
      </svg>
      <figcaption className="mi-caption">ILLUSTRATIVE / NOT LIVE</figcaption>
    </figure>
  );
}
