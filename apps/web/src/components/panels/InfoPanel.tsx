import type { ComponentType } from 'react';
import { motion } from 'framer-motion';
import { PANEL_LABELS, type PanelId } from '../../data/landingContent';
import ModalDialog from '../ui/ModalDialog';
import AgentsPanel from './AgentsPanel';
import DocsPanel from './DocsPanel';
import MarketsPanel from './MarketsPanel';
import ProtocolPanel from './ProtocolPanel';

const PANEL_COMPONENTS: Record<PanelId, ComponentType> = {
  protocol: ProtocolPanel,
  markets: MarketsPanel,
  agents: AgentsPanel,
  docs: DocsPanel,
};

interface InfoPanelProps {
  activePanel: PanelId | null;
  onClose: () => void;
}

export default function InfoPanel({ activePanel, onClose }: InfoPanelProps) {
  const ActivePanelContent = activePanel ? PANEL_COMPONENTS[activePanel] : null;

  return (
    <ModalDialog
      open={activePanel !== null}
      kicker={activePanel ? PANEL_LABELS[activePanel] : ''}
      onClose={onClose}
    >
      {/* Key resets internal panel state (e.g. LONG/SHORT tab) and animates entry on open. */}
      {ActivePanelContent ? (
        <motion.div
          key={activePanel}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        >
          <ActivePanelContent />
        </motion.div>
      ) : null}
    </ModalDialog>
  );
}
