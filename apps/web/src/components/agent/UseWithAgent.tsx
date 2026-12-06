import { useEffect, useRef, useState } from 'react';
import { useResource } from '../../hooks/useResource';
import type { Market } from '../../lib/api';
import { AGENTS_DOC, MCP_CONFIG, MCP_DOC, PLACEHOLDER_MARKET, SKILL_GITHUB_RAW, SKILL_INSTALL, curlMarkets, curlQuote, skillFile, skillPrompt, tsSnippet } from '../../lib/agentSnippets';
import AgentIcons from './AgentIcons';
import CodeBlock from './CodeBlock';
import './agent.css';

const WAYS = ['Skill', 'MCP', 'HTTP', 'TypeScript'] as const;
type Way = (typeof WAYS)[number];

function Body({ way, api, market }: { way: Way; api: string; market: string }) {
  if (way === 'Skill') {
    return (
      <>
        <p>Your agent can read the skill from this address, or you can install it once.</p>
        <CodeBlock code={`${api}/skills.md`} label="skill address" />
        <CodeBlock code={SKILL_INSTALL} label="install command" />
        <a className="ua-doc" href={SKILL_GITHUB_RAW} target="_blank" rel="noreferrer">Skill on GitHub ↗</a>
      </>
    );
  }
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

/**
 * One button: copy a prompt that teaches the person's own agent how to use Hedgent. A small link downloads the
 * same text as an Agent Skill (SKILL.md), and "Manual setup" opens the MCP / HTTP / TypeScript snippets.
 */
export default function UseWithAgent({ marketAddress, className = '' }: { marketAddress?: string | null; className?: string }) {
  const [way, setWay] = useState<Way | null>(null);
  const [copied, setCopied] = useState<'idle' | 'ok' | 'failed'>('idle');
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

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(skillPrompt(api));
      setCopied('ok');
    } catch {
      setCopied('failed');
    }
    window.setTimeout(() => setCopied('idle'), 2500);
  };

  const downloadSkill = () => {
    const url = URL.createObjectURL(new Blob([skillFile(api)], { type: 'text/markdown' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'SKILL.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className={`ua ${className}`} aria-labelledby="ua-title">
      <div className="ua-main-block">
        <h2 id="ua-title" className="ua-title">Use Hedgent with your agent</h2>
        <p className="ua-line">One line to paste. Your agent reads our skill and learns the markets, quotes and proof.</p>
        <AgentIcons />
      </div>
      <div className="ua-actions" role="group" aria-label="Connect an agent">
        <button type="button" className="ua-cta" onClick={() => void copyPrompt()}>
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h8" /></g></svg>
          {copied === 'ok' ? 'Copied' : copied === 'failed' ? 'Copy failed' : 'Copy prompt'}
        </button>
        <div className="ua-more">
          <button type="button" className="ua-link" onClick={downloadSkill}>Skill file</button>
          <span aria-hidden="true">·</span>
          <button type="button" className="ua-link" onClick={() => setWay('Skill')}>Setup</button>
        </div>
      </div>
      <span className="ua-sr" role="status" aria-live="polite">{copied === 'ok' ? 'Prompt copied' : ''}</span>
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
