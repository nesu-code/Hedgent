import type { MouseEvent } from 'react';
import { HERO_HEADING_LINES, HERO_STATS, type PanelId } from '../../data/landingContent';

interface HeroSectionProps {
  inert?: boolean;
  onOpenPanel: (panel: PanelId, trigger: HTMLElement) => void;
}

export default function HeroSection({ inert = false, onOpenPanel }: HeroSectionProps) {
  function handleActionClick(event: MouseEvent<HTMLAnchorElement>, panel: PanelId) {
    event.preventDefault();
    onOpenPanel(panel, event.currentTarget);
  }

  return (
    <main className="hero" id="vision" inert={inert || undefined}>
      <h1>
        {HERO_HEADING_LINES.map((line) => (
          <span key={line} className="heading-line">
            <span className="heading-line-inner">{line}</span>
          </span>
        ))}
      </h1>
      <p>
        Your agents earn at a fixed price. AI compute doesn’t.
        <br /> Hedge token &amp; GPU costs onchain before spikes eat your margin.
      </p>
      <div className="ctas">
        <a
          className="btn btn--primary"
          href="#markets"
          onClick={(event) => handleActionClick(event, 'markets')}
        >
          Explore Markets
        </a>
        <a
          className="btn btn--ghost dash-box"
          href="#protocol"
          onClick={(event) => handleActionClick(event, 'protocol')}
        >
          How It Works
        </a>
      </div>
      <ul className="stats" aria-label="Key product highlights">
        {HERO_STATS.map((stat) => (
          <li key={stat}>{stat}</li>
        ))}
      </ul>
    </main>
  );
}
