import { motion } from 'framer-motion';
import { VALUE_PILLARS, type PanelId } from '../../data/landingContent';
import SectionHeader from '../ui/SectionHeader';

interface ArchitectureSectionProps {
  inert?: boolean;
  onOpenPanel: (panel: PanelId, trigger: HTMLElement) => void;
}

export default function ArchitectureSection({
  inert = false,
  onOpenPanel,
}: ArchitectureSectionProps) {
  return (
    <section
      className="band"
      id="architecture"
      aria-labelledby="architecture-heading"
      inert={inert || undefined}
    >
      <SectionHeader
        kicker="01 / WHY HEDGENT"
        headingId="architecture-heading"
        title="AI compute bills spike. Your revenue doesn’t."
        lead="Hedgent gives AI builders and autonomous agents a simple onchain hedge against rising token and GPU prices."
      />

      <ol className="pipeline-grid">
        {VALUE_PILLARS.map((pillar) => (
          <motion.li
            key={pillar.num}
            className="pipeline-card"
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.995 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="pipeline-top">
              <span className="pipeline-num">{pillar.num}</span>
              <span className="pipeline-tag">{pillar.tag}</span>
            </div>
            <h3>{pillar.title}</h3>
            <p className="pipeline-body">{pillar.body}</p>
            <p className="pipeline-artifact">{pillar.metric}</p>
            <button
              type="button"
              className="pipeline-action"
              onClick={(event) => onOpenPanel(pillar.panelId, event.currentTarget)}
            >
              <span>{pillar.actionLabel}</span>
              <span aria-hidden="true">→</span>
            </button>
          </motion.li>
        ))}
      </ol>
    </section>
  );
}
