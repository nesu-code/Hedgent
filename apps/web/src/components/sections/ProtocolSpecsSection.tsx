import { motion } from 'framer-motion';
import { WEB3_CAPABILITIES } from '../../data/landingContent';
import SectionHeader from '../ui/SectionHeader';

interface ProtocolSpecsSectionProps {
  inert?: boolean;
}

export default function ProtocolSpecsSection({ inert = false }: ProtocolSpecsSectionProps) {
  return (
    <section
      className="band"
      id="primitives"
      aria-labelledby="primitives-heading"
      inert={inert || undefined}
    >
      <SectionHeader
        kicker="03 / AGENTIC FINANCE"
        headingId="primitives-heading"
        title="Built for autonomous AI treasuries."
        lead="Everything runs natively on Hedera so AI agents can hedge compute risk without human babysitting."
      />

      <div className="capability-grid">
        {WEB3_CAPABILITIES.map((cap) => (
          <motion.article
            key={cap.num}
            className="capability-card"
            whileHover={{ y: -2 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="pipeline-top">
              <span className="pipeline-num">{cap.num}</span>
              <span className="pipeline-tag">{cap.tag}</span>
            </div>
            <h3>{cap.title}</h3>
            <p>{cap.body}</p>
          </motion.article>
        ))}
      </div>
    </section>
  );
}
