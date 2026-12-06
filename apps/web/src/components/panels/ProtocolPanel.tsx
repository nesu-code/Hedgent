import { PROTOCOL_FINAL_STEP, PROTOCOL_GRID_STEPS } from '../../data/landingContent';
import { PanelBlock, PanelNote } from '../ui/PanelPrimitives';

export default function ProtocolPanel() {
  return (
    <>
      <h2 id="panel-title">
        Cost protection for
        <br />
        AI agents.
      </h2>
      <p>
        Your AI service charges customers a flat price, while token and GPU bills fluctuate.
        Hedgent lets an agent offset changes in{' '}
        <strong>AI token and GPU rental prices</strong>.
      </p>
      <div className="panel-grid">
        {PROTOCOL_GRID_STEPS.map((step) => (
          <PanelBlock key={step.num} kicker={step.num} title={step.title} body={step.body} />
        ))}
      </div>
      <PanelBlock
        kicker={PROTOCOL_FINAL_STEP.num}
        title={PROTOCOL_FINAL_STEP.title}
        body={PROTOCOL_FINAL_STEP.body}
      />
      <PanelNote spaced>
        Hackathon preview on Hedera testnet. Public index prices may differ from your exact bill,
        so a payout does not guarantee fixed profit.
      </PanelNote>
    </>
  );
}
