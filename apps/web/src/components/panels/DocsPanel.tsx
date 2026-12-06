import { DOCS_FAQ_ITEMS } from '../../data/landingContent';

export default function DocsPanel() {
  return (
    <>
      <h2 id="panel-title">Common questions.</h2>
      <p>Quick answers about how Hedgent works and what it does not promise.</p>
      {DOCS_FAQ_ITEMS.map((item) => (
        <details key={item.question} open={item.defaultOpen}>
          <summary>{item.question}</summary>
          <p>{item.answer}</p>
        </details>
      ))}
      <p className="panel-link-row">
        <a
          className="text-link"
          href="https://ethglobal.com/events/agenticmarkets/prizes/hedera"
          target="_blank"
          rel="noopener noreferrer"
        >
          Explore the Hedera track ↗
        </a>
      </p>
    </>
  );
}
