import { useId, useState, type KeyboardEvent } from 'react';
import { AGENTS_DOC, MCP_CONFIG, MCP_DOC, PLACEHOLDER_MARKET, curlMarkets, curlPaid, curlQuote, tsSnippet } from '../../lib/agentSnippets';
import CodeBlock from '../agent/CodeBlock';

const TABS = ['MCP', 'HTTP API', 'TypeScript', 'Earn'] as const;

function ExtA({ href, children }: { href: string; children: string }) {
  return <a className="term-link" href={href} target="_blank" rel="noreferrer">{children} ↗</a>;
}

/** How other people connect their own agent. Each tab is copy-paste ready; nothing here holds a key. */
export default function UseWithAgents({ apiBase, marketAddress }: { apiBase: string; marketAddress: string | null }) {
  const [tab, setTab] = useState(0);
  const uid = useId();
  const onKey = (e: KeyboardEvent) => {
    const next = e.key === 'ArrowRight' ? tab + 1 : e.key === 'ArrowLeft' ? tab - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const i = (next + TABS.length) % TABS.length;
    setTab(i);
    document.getElementById(`${uid}-tab-${i}`)?.focus();
  };

  return (
    <section id="use-with-agents" className="cs-section" aria-labelledby="cs-use-h">
      <h2 id="cs-use-h" className="cs-h2">Use Hedgent with your agent</h2>
      <p className="cs-sub">Read prices, get a quote and see the proof from your own agent.</p>

      <div className="cs-tabs" role="tablist" aria-label="Ways to connect an agent" onKeyDown={onKey}>
        {TABS.map((t, i) => (
          <button key={t} type="button" role="tab" id={`${uid}-tab-${i}`} aria-selected={tab === i} aria-controls={`${uid}-panel-${i}`} tabIndex={tab === i ? 0 : -1} className={`cs-tab${tab === i ? ' is-active' : ''}`} onClick={() => setTab(i)}>{t}</button>
        ))}
      </div>

      <div role="tabpanel" id={`${uid}-panel-${tab}`} aria-labelledby={`${uid}-tab-${tab}`} className="cs-panel">
        {tab === 0 && (
          <>
            <p>Add to <code>claude_desktop_config.json</code> or <code>.mcp.json</code>. <ExtA href={MCP_DOC}>MCP guide</ExtA></p>
            <CodeBlock code={MCP_CONFIG} label="MCP config" />
          </>
        )}
        {tab === 1 && (
          <>
            <p>List markets, get a quote, then pay for data with x402. <ExtA href={AGENTS_DOC}>Full request shapes</ExtA></p>
            <CodeBlock code={curlMarkets(apiBase)} label="curl: list markets" />
            <CodeBlock code={curlQuote(marketAddress ?? PLACEHOLDER_MARKET)} label="curl: get a quote" />
            <CodeBlock code={curlPaid} label="curl: paid calls with x402" />
          </>
        )}
        {tab === 2 && (
          <>
            <p>Plain <code>fetch</code>, no packages. <ExtA href={AGENTS_DOC}>Build an agent</ExtA></p>
            <CodeBlock code={tsSnippet(apiBase)} label="TypeScript example" />
          </>
        )}
        {tab === 3 && (
          <>
            <ul className="cs-earn">
              <li><b>Sell data</b> over x402.</li>
              <li><b>Sell hedge plans</b> with the Advisor.</li>
              <li><b>Make markets</b> on v2 and keep the spread.</li>
            </ul>
            <p className="cs-fine"><ExtA href={AGENTS_DOC}>docs/AGENTS.md</ExtA> · <ExtA href={MCP_DOC}>docs/MCP.md</ExtA></p>
          </>
        )}
      </div>
    </section>
  );
}
