import { useId, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { SCENARIO_PRESETS, type PanelId } from '../../data/landingContent';
import {
  DEFAULT_COST_DELTA_PCT,
  MAX_COST_DELTA_PCT,
  MIN_COST_DELTA_PCT,
  computePositionPayoff,
  type PositionSide,
} from '../../lib/payoff';
import SectionHeader from '../ui/SectionHeader';

interface PayoffExplorerSectionProps {
  inert?: boolean;
  onOpenPanel: (panel: PanelId, trigger: HTMLElement) => void;
}

const REGIME_LABELS = {
  drop: 'Compute gets cheaper · SHORT captures the upside',
  balanced: 'Balanced market · $1 USDC splits evenly',
  spike: 'Compute costs surge · LONG shields your margin',
} as const;

export default function PayoffExplorerSection({
  inert = false,
  onOpenPanel,
}: PayoffExplorerSectionProps) {
  const [selectedSide, setSelectedSide] = useState<PositionSide>('long');
  const [deltaPercent, setDeltaPercent] = useState(DEFAULT_COST_DELTA_PCT);
  const sliderId = useId();

  const payoff = computePositionPayoff(deltaPercent);
  const selectedUsdc = selectedSide === 'long' ? payoff.longUsdc : payoff.shortUsdc;
  const selectedShare =
    selectedSide === 'long' ? payoff.longPercent.toFixed(0) : payoff.shortPercent.toFixed(0);
  const formattedDelta =
    payoff.deltaPercent > 0 ? `+${payoff.deltaPercent}%` : `${payoff.deltaPercent}%`;

  return (
    <section
      className="band"
      id="mechanics"
      aria-labelledby="mechanics-heading"
      inert={inert || undefined}
    >
      <SectionHeader
        kicker="02 / MARKET SIMULATOR"
        headingId="mechanics-heading"
        title="Pick your side. Backed by $1 USDC."
        lead="Test how a $1.00 USDC position splits between buyers hedging rising AI bills (LONG) and traders backing cheaper compute (SHORT)."
      />

      <div className="payoff-shell">
        <div className="payoff-controls">
          <div className="side-picker" role="group" aria-label="Choose position side">
            <button
              type="button"
              className={`side-pick-btn${selectedSide === 'long' ? ' is-selected-long' : ''}`}
              aria-pressed={selectedSide === 'long'}
              onClick={() => setSelectedSide('long')}
            >
              <span className="side-pick-title">LONG · Cost Shield</span>
              <span className="side-pick-sub">Wins when AI costs rise</span>
            </button>
            <button
              type="button"
              className={`side-pick-btn${selectedSide === 'short' ? ' is-selected-short' : ''}`}
              aria-pressed={selectedSide === 'short'}
              onClick={() => setSelectedSide('short')}
            >
              <span className="side-pick-title">SHORT · Cost Bear</span>
              <span className="side-pick-sub">Wins when compute drops</span>
            </button>
          </div>

          <div className="payoff-heading-row">
            <label className="payoff-label" htmlFor={sliderId}>
              AI compute price move
            </label>
            <output className="payoff-index-readout" htmlFor={sliderId}>
              {formattedDelta}
            </output>
          </div>

          <input
            id={sliderId}
            className="payoff-slider"
            type="range"
            min={MIN_COST_DELTA_PCT}
            max={MAX_COST_DELTA_PCT}
            step={1}
            value={deltaPercent}
            aria-valuetext={`${formattedDelta} compute cost move`}
            onChange={(event) => setDeltaPercent(Number(event.target.value))}
          />

          <div className="payoff-scale" aria-hidden="true">
            <span>-30% Cheaper</span>
            <span>0% Flat</span>
            <span>+30% Surge</span>
          </div>

          <div className="payoff-presets" role="group" aria-label="Market scenarios">
            {SCENARIO_PRESETS.map((preset) => {
              const active = deltaPercent === preset.deltaPercent;
              return (
                <motion.button
                  key={preset.label}
                  type="button"
                  className={`payoff-preset${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  whileTap={{ scale: 0.96 }}
                  transition={{ duration: 0.12 }}
                  onClick={() => setDeltaPercent(preset.deltaPercent)}
                >
                  {preset.label}
                </motion.button>
              );
            })}
          </div>
        </div>

        <div className="payoff-output">
          <div className="payoff-regime-row">
            <AnimatePresence mode="wait">
              <motion.span
                key={payoff.regime}
                className="payoff-regime-pill"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.14 }}
              >
                {REGIME_LABELS[payoff.regime]}
              </motion.span>
            </AnimatePresence>
            <span className="payoff-invariant">Pool = $1.00 USDC</span>
          </div>

          <div
            className="payoff-bar"
            role="img"
            aria-label={`LONG receives ${payoff.longPercent.toFixed(0)}% and SHORT receives ${payoff.shortPercent.toFixed(0)}% of the $1.00 USDC pool`}
          >
            <motion.div
              className="payoff-bar-long"
              initial={false}
              animate={{ width: `${payoff.longPercent}%` }}
              transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            />
            <motion.div
              className="payoff-bar-short"
              initial={false}
              animate={{ width: `${payoff.shortPercent}%` }}
              transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            />
          </div>

          <div className="payoff-metrics">
            <div className="payoff-metric payoff-metric--highlight">
              <span className="payoff-metric-label payoff-metric-label--long">
                YOUR {selectedSide.toUpperCase()} PAYOUT
              </span>
              <strong className="payoff-metric-value">${selectedUsdc} USDC</strong>
              <span className="payoff-metric-sub">{selectedShare}% of $1.00 pool</span>
            </div>

            <div className="payoff-metric">
              <span className="payoff-metric-label">OTHER SIDE ({selectedSide === 'long' ? 'SHORT' : 'LONG'})</span>
              <strong className="payoff-metric-value">
                ${selectedSide === 'long' ? payoff.shortUsdc : payoff.longUsdc} USDC
              </strong>
              <span className="payoff-metric-sub">Zero leverage · 0% liquidation</span>
            </div>
          </div>

          <div className="payoff-foot-row">
            <p className="payoff-disclaimer">
              Preview simulation. Max payout per pair is capped at $1.00 test USDC on Hedera.
            </p>
            <button
              type="button"
              className="pipeline-action"
              onClick={(event) => onOpenPanel('markets', event.currentTarget)}
            >
              <span>How pairs settle</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
