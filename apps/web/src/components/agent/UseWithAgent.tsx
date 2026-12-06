import { useEffect, useRef, useState } from 'react';
import { useResource } from '../../hooks/useResource';
import type { Market } from '../../lib/api';
import { AGENTS_DOC, MCP_CONFIG, MCP_DOC, PLACEHOLDER_MARKET, curlMarkets, curlQuote, tsSnippet } from '../../lib/agentSnippets';
import CodeBlock from './CodeBlock';
import './agent.css';

const WAYS = ['MCP', 'HTTP', 'TypeScript'] as const;
type Way = (typeof WAYS)[number];

function Body({ way, api, market }: { way: Way; api: string; market: string }) {
  if (way === 'MCP') {
    return (
      <>
        <p>Add this to <code>claude_desktop_config.json</code> or <code>.mcp.json</code>.</p>
        <CodeBlock code={MCP_CONFIG} label="MCP config" />
        <a className="ua-doc" href={MCP_DOC} target="_blank" rel="noreferrer">MCP guide ↗</a>
      </>
    );
  }
  if (way === 'HTTP') {
    return (
      <>
        <p>List markets, then ask for a signed quote.</p>
        <CodeBlock code={curlMarkets(api)} label="curl: list markets" />
        <CodeBlock code={curlQuote(market)} label="curl: get a quote" />
        <a className="ua-doc" href={AGENTS_DOC} target="_blank" rel="noreferrer">Full request shapes ↗</a>
      </>
    );
  }
  return (
    <>
      <p>Plain <code>fetch</code>, no packages.</p>
      <CodeBlock code={tsSnippet(api)} label="TypeScript example" />
      <a className="ua-doc" href={AGENTS_DOC} target="_blank" rel="noreferrer">Build an agent on Hedgent ↗</a>
    </>
  );
}

/** Slim card with three buttons; each opens a modal holding the copyable snippet. Works on any page. */
export default function UseWithAgent({ marketAddress, className = '' }: { marketAddress?: string | null; className?: string }) {
  const [way, setWay] = useState<Way | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const fetched = useResource<{ markets: Market[] }>(marketAddress === undefined ? '/v1/markets' : null, 0);
  const market = marketAddress ?? fetched.data?.markets.find((m) => m.status === 'open')?.address ?? PLACEHOLDER_MARKET;
  const api = window.location.origin;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (way && !d.open) d.showModal();
    else if (!way && d.open) d.close();
  }, [way]);

  return (
    <section className={`ua ${className}`} aria-labelledby="ua-title">
      <div className="ua-copy-text">
        <h2 id="ua-title" className="ua-title">Use Hedgent with your agent</h2>
        <p className="ua-line">Read prices, get a quote and see the proof from your own agent.</p>
      </div>
      <div className="ua-btns" role="group" aria-label="Ways to connect an agent">
        {WAYS.map((w) => <button key={w} type="button" className="ua-btn" onClick={() => setWay(w)}>{w}</button>)}
      </div>
      <dialog
        ref={ref}
        className="ua-dialog"
        aria-label={way ? `Use Hedgent with ${way}` : 'Use Hedgent with your agent'}
        onClose={() => setWay(null)}
        onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}
      >
        <div className="ua-dhead">
          <div className="ua-tabs" role="group" aria-label="Snippet type">
            {WAYS.map((w) => <button key={w} type="button" aria-pressed={way === w} className={way === w ? 'on' : ''} onClick={() => setWay(w)}>{w}</button>)}
          </div>
          <button type="button" className="ua-x" aria-label="Close" onClick={() => ref.current?.close()}>×</button>
        </div>
        {way && <Body way={way} api={api} market={market} />}
        <p className="ua-fine">Test network only, no real money.</p>
      </dialog>
    </section>
  );
}
