import { useState } from 'react';
import PayoffChart from '../PayoffChart';
import {
  DEFAULT_COST_DELTA_PCT,
  MAX_COST_DELTA_PCT,
  MIN_COST_DELTA_PCT,
  MICROS_PER_UNIT,
  computePositionPayoff,
  type PositionSide,
} from '../../lib/payoff';
import { Hint } from '../ui/Hint';
import { Card } from './primitives';

/** Sizing preview only: execution uses maker-signed quotes, never this form. */
export default function PositionPreview({ seriesId }: { seriesId: string | undefined }) {
  const [side, setSide] = useState<PositionSide>('long');
  const [delta, setDelta] = useState(DEFAULT_COST_DELTA_PCT);
  const [size, setSize] = useState('10');
  const [copied, setCopied] = useState(false);

  const payoff = computePositionPayoff(delta);
  const units = Math.max(0, Number(size) || 0);
  const mine = side === 'long' ? payoff.longMicros : payoff.shortMicros;
  const payout = (micros: number) => `$${((units * micros) / MICROS_PER_UNIT).toFixed(2)}`;

  const command = `pnpm --filter @hedgent/server market hedge ${seriesId ?? '<seriesId>'} <jobId> quotes.json`;
  const copy = () => {
    void navigator.clipboard?.writeText(command).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <Card id="term-ticket-h" title={<Hint term="positionPreview">Position preview</Hint>} className="term-card--ticket" aside={<span className="term-dim"><Hint term="pairRule">$1.00 / pair</Hint></span>}>
      <div className="term-side" role="group" aria-label="Position side">
        <SideButton side="long" active={side} onPick={setSide} label="Rises (LONG)" hint="Wins if costs rise" />
        <SideButton side="short" active={side} onPick={setSide} label="Falls (SHORT)" hint="Wins if costs fall" />
      </div>
      <p className="term-note"><Hint term="long">What is Rises (LONG)?</Hint> · <Hint term="short">What is Falls (SHORT)?</Hint></p>

      <label className="term-field">
        <span>Size (USDC)</span>
        <input type="number" min="0" step="1" inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} />
      </label>

      <label className="term-field" htmlFor="term-delta">
        <span><Hint term="costMove">Settlement move</Hint> <output className="term-delta">{delta > 0 ? `+${delta}` : delta}%</output></span>
        <input
          id="term-delta"
          className="term-slider"
          type="range"
          min={MIN_COST_DELTA_PCT}
          max={MAX_COST_DELTA_PCT}
          step={1}
          value={delta}
          aria-valuetext={`${delta}% compute cost move`}
          onChange={(e) => setDelta(Number(e.target.value))}
        />
      </label>

      <PayoffChart delta={delta} side={side} />

      <dl className="term-est">
        <div><dt>Est. {side === 'long' ? 'Rises (LONG)' : 'Falls (SHORT)'} payout</dt><dd className="term-est-hi">{payout(mine)}</dd></div>
        <div><dt>Other side</dt><dd>{payout(MICROS_PER_UNIT - mine)}</dd></div>
        <div><dt><Hint term="leverage">Leverage</Hint></dt><dd>None</dd></div>
      </dl>

      <p className="term-note">Calculator only: nothing is bought here. Real purchases use signed quotes through the operator CLI.</p>
      <button type="button" className="term-btn term-btn--primary" onClick={copy}>
        {copied ? 'Copied' : 'Copy hedge CLI command'}
      </button>
    </Card>
  );
}

function SideButton({ side, active, onPick, label, hint }: {
  side: PositionSide;
  active: PositionSide;
  onPick: (side: PositionSide) => void;
  label: string;
  hint: string;
}) {
  const on = side === active;
  return (
    <button
      type="button"
      aria-pressed={on}
      className={`term-side-btn term-side-btn--${side}${on ? ' is-active' : ''}`}
      onClick={() => onPick(side)}
    >
      {label}<small>{hint}</small>
    </button>
  );
}
