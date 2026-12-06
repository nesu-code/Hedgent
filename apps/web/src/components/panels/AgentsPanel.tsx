import { AGENT_FLOW_STEPS } from '../../data/landingContent';
import { PanelNote } from '../ui/PanelPrimitives';

export default function AgentsPanel() {
  return (
    <>
      <h2 id="panel-title">
        An agent can act.
        <br />
        Within your budget.
      </h2>
      <p>
        Hedgent connects your agent’s actual AI receipts, public price data, and a capped trade.
      </p>
      <ol>
        {AGENT_FLOW_STEPS.map((step) => (
          <li key={step.title}>
            <strong>{step.title}</strong> {step.body}
          </li>
        ))}
      </ol>
      <PanelNote>
        Agent integration and paid price snapshots are part of the hackathon MVP. This preview page
        does not accept payments or place trades.
      </PanelNote>
    </>
  );
}
