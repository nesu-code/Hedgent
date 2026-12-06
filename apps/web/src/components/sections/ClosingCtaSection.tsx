import type { MouseEvent } from 'react';
import type { PanelId } from '../../data/landingContent';

interface ClosingCtaSectionProps {
  inert?: boolean;
  onOpenPanel: (panel: PanelId, trigger: HTMLElement) => void;
}

export default function ClosingCtaSection({
  inert = false,
  onOpenPanel,
}: ClosingCtaSectionProps) {
  function handleOpen(event: MouseEvent<HTMLAnchorElement>, panel: PanelId) {
    event.preventDefault();
    onOpenPanel(panel, event.currentTarget);
  }

  return (
    <section
      className="band band--closing"
      aria-labelledby="closing-heading"
      inert={inert || undefined}
    >
      <div className="closing-inner">
        <div className="closing-copy">
          <p className="section-kicker">04 / HEDERA TESTNET</p>
          <h2 className="closing-title" id="closing-heading">
            Protect your agent’s margin before the next spike.
          </h2>
          <p className="closing-body">
            Built for ETHGlobal Agentic Markets on Hedera. Explore the market design or see how
            agents trade within your budget.
          </p>
        </div>

        <div className="closing-actions">
          <a
            className="btn btn--primary"
            href="#markets"
            onClick={(event) => handleOpen(event, 'markets')}
          >
            Explore Markets
          </a>
          <a
            className="btn btn--ghost dash-box"
            href="#agents"
            onClick={(event) => handleOpen(event, 'agents')}
          >
            For Agents
          </a>
        </div>
      </div>
    </section>
  );
}
