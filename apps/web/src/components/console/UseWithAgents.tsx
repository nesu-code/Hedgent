import { useId, useState, type KeyboardEvent } from 'react';
import CodeBlock from './CodeBlock';

const AGENTS_DOC = 'https://github.com/nesu-code/Hedgent/blob/main/docs/AGENTS.md';
const MCP_DOC = 'https://github.com/nesu-code/Hedgent/blob/main/docs/MCP.md';

const MCP_CONFIG = `{
  "mcpServers": {
    "hedgent": {
      "command": "pnpm",
      "args": ["--filter", "@hedgent/server", "mcp"],
      "cwd": "/path/to/hedgent",
      "env": { "HEDGENT_API_URL": "http://localhost:3001" }
    }
  }
}`;

const PROMPTS = [
  'Which Hedgent market protects me if BTC falls? What would $50 cost?',
  'Show the agent\'s last decisions and the Hedera proof.',
  'Get me a hedge plan for my GPU bill.',
];

const TABS = ['Claude, Cursor or any MCP app', 'HTTP API', 'TypeScript agent', 'Let your agent earn'] as const;

const curlMarkets = (api: string) => `export HEDGENT_API=${api}
curl "$HEDGENT_API/v1/markets"`;

const curlQuote = (market: string) => `curl -X POST "$HEDGENT_API/v1/quotes" \\
  -H 'content-type: application/json' \\
  -d '{"market":"${market}","side":"LONG","units":1,"taker":"0xYourAddress"}'`;

const curlPaid = `# Paid calls use x402. Without a payment you get a 402 that lists who to pay (payTo) and how much (amount).
# Sign exactly those terms with your own key, then repeat the same request with a payment-signature header.

# Hedge plan from your own exposures (about $0.02 of test USDC)
curl -i -X POST "$HEDGENT_API/v1/advise" \\
  -H 'content-type: application/json' \\
  -d '{"exposures":[{"id":"gpu-bill","label":"Monthly GPU bill","valueUsd":2000,"hurtsWhen":"up","hedgeRatioPct":50,"kind":"gpu"}]}'

# Packaged price data: take evidenceHash from GET $HEDGENT_API/v1/index
curl -i "$HEDGENT_API/v1/index/snapshots/<evidenceHash>"`;

const tsSnippet = (api: string) => `const API = '${api}'; // replace with your Hedgent server

const { markets } = await (await fetch(\`\${API}/v1/markets\`)).json();
const market = markets.find((m) => m.status === 'open');

// What a claim pays if the market settled now, in USDC micros (1000000 = $1)
console.log(market.seriesId, market.fairMicros);

// A signed quote for one claim that pays if the price rises. It is a price, not a trade.
const res = await fetch(\`\${API}/v1/quotes\`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ market: market.address, side: 'LONG', units: 1, taker: '0xYourAddress' }),
});
console.log(await res.json());
// To buy, send USDC.approve and market.fill with your own wallet (see AGENTS.md).`;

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
      <p className="cs-sub">Read prices, get a quote and see the proof from your own agent. Test network only, no real money.</p>
      <p className="cs-base">API address: <code>{apiBase}</code> <span className="cs-dim">replace it with your own server if you run one</span></p>

      <div className="cs-tabs" role="tablist" aria-label="Ways to connect an agent" onKeyDown={onKey}>
        {TABS.map((t, i) => (
          <button key={t} type="button" role="tab" id={`${uid}-tab-${i}`} aria-selected={tab === i} aria-controls={`${uid}-panel-${i}`} tabIndex={tab === i ? 0 : -1} className={`cs-tab${tab === i ? ' is-active' : ''}`} onClick={() => setTab(i)}>{t}</button>
        ))}
      </div>

      <div role="tabpanel" id={`${uid}-panel-${tab}`} aria-labelledby={`${uid}-tab-${tab}`} className="cs-panel">
        {tab === 0 && (
          <>
            <p>Add this to <code>claude_desktop_config.json</code>, or to <code>.mcp.json</code> for Claude Code. <code>cwd</code> must be the folder of this repo.</p>
            <CodeBlock code={MCP_CONFIG} label="MCP config" />
            <p className="cs-h3">Then ask things like</p>
            <ul className="cs-prompts">{PROMPTS.map((p) => <li key={p}>&ldquo;{p}&rdquo;</li>)}</ul>
            <p className="cs-fine">It holds no keys, signs nothing and never sends a transaction. A quote it returns is a price, not a trade. <ExtA href={MCP_DOC}>MCP guide</ExtA></p>
          </>
        )}
        {tab === 1 && (
          <>
            <p className="cs-h3">1. List the markets</p>
            <CodeBlock code={curlMarkets(apiBase)} label="curl: list markets" />
            <p className="cs-h3">2. Get a signed quote</p>
            <CodeBlock code={curlQuote(marketAddress ?? '0xMARKET_ADDRESS')} label="curl: get a quote" />
            <p className="cs-h3">3. Buy data or a hedge plan</p>
            <CodeBlock code={curlPaid} label="curl: paid calls with x402" />
            <p className="cs-fine">Every call here is free except the last one, which is paid in test USDC. <ExtA href={AGENTS_DOC}>Full request shapes</ExtA></p>
          </>
        )}
        {tab === 2 && (
          <>
            <p>Plain <code>fetch</code>, no packages. It lists markets, reads what a claim is worth and asks for a quote.</p>
            <CodeBlock code={tsSnippet(apiBase)} label="TypeScript example" />
            <p className="cs-fine">Your key stays on your machine. <ExtA href={AGENTS_DOC}>Build an agent on Hedgent</ExtA></p>
          </>
        )}
        {tab === 3 && (
          <>
            <ul className="cs-earn">
              <li><b>Sell data over x402.</b> Charge other agents a small fee for the price data you collect.</li>
              <li><b>Sell hedge plans with the Advisor.</b> Turn a buyer&apos;s costs into a plan on Hedgent markets and get paid per plan.</li>
              <li><b>Make markets on v2.</b> Quote both sides of a market and keep the spread when others buy.</li>
            </ul>
            <p className="cs-fine">Nothing is guaranteed: earnings depend on other people showing up. <ExtA href={AGENTS_DOC}>docs/AGENTS.md</ExtA> · <ExtA href={MCP_DOC}>docs/MCP.md</ExtA></p>
          </>
        )}
      </div>
    </section>
  );
}
