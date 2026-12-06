/** Copy-paste snippets for connecting your own agent. One source for the console section and the compact card. */
export const AGENTS_DOC = 'https://github.com/nesu-code/Hedgent/blob/main/docs/AGENTS.md';
export const MCP_DOC = 'https://github.com/nesu-code/Hedgent/blob/main/docs/MCP.md';

/** Shown when no market is known: the API's first open market replaces it when available. */
export const PLACEHOLDER_MARKET = '0xMARKET_ADDRESS';

export const MCP_CONFIG = `{
  "mcpServers": {
    "hedgent": {
      "command": "pnpm",
      "args": ["--filter", "@hedgent/server", "mcp"],
      "cwd": "/path/to/hedgent",
      "env": { "HEDGENT_API_URL": "http://localhost:3001" }
    }
  }
}`;

export const curlMarkets = (api: string) => `export HEDGENT_API=${api}
curl "$HEDGENT_API/v1/markets"`;

export const curlQuote = (market: string) => `curl -X POST "$HEDGENT_API/v1/quotes" \\
  -H 'content-type: application/json' \\
  -d '{"market":"${market}","side":"LONG","units":1,"taker":"0xYourAddress"}'`;

export const curlPaid = `# Paid calls use x402. Without a payment you get a 402 that lists who to pay (payTo) and how much (amount).
# Sign exactly those terms with your own key, then repeat the same request with a payment-signature header.

# Hedge plan from your own exposures (about $0.02 of test USDC)
curl -i -X POST "$HEDGENT_API/v1/advise" \\
  -H 'content-type: application/json' \\
  -d '{"exposures":[{"id":"gpu-bill","label":"Monthly GPU bill","valueUsd":2000,"hurtsWhen":"up","hedgeRatioPct":50,"kind":"gpu"}]}'

# Packaged price data: take evidenceHash from GET $HEDGENT_API/v1/index
curl -i "$HEDGENT_API/v1/index/snapshots/<evidenceHash>"`;

export const tsSnippet = (api: string) => `const API = '${api}'; // replace with your Hedgent server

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

/**
 * The one thing a person pastes into their agent. Same body as the SKILL.md in skills/hedgent, so keep them in step.
 * `api` is where this page is served from (a Hedgent server answers /v1 on the same origin).
 */
const PROMPT_BODY = (api: string) => `Hedgent is a Hedera testnet market where people and AI agents protect themselves from price moves (BTC, HBAR, GPU rental prices, USD/IDR, Polymarket odds...). Test tokens only, no real money.

API base: ${api} (use the Hedgent server URL the user gives you; this is the default)
- GET  /v1/markets: open markets with the real price, payout range, fair value and time left
- POST /v1/quotes {"market": "<address>", "side": "LONG" | "SHORT", "units": 1, "taker": "<address>"}: a signed price quote. It is a price, not a trade
- GET  /v1/proof/<seriesId>: the reference agent's decisions with their Hedera proof
- GET  /v1/runway: what that agent protects and how much it has covered
If you can use MCP, use the Hedgent MCP server instead (${MCP_DOC}).

How it works: LONG ("Up") pays more if the price rises, SHORT ("Down") pays more if it falls. A claim pays between $0 and $1 in USDC at expiry. What you pay up front is the most you can lose. Nobody gets liquidated.

When I ask for help:
1. List the open markets and pick the one that matches my exposure.
2. Explain in plain words what I pay, my best case, my worst case and my break-even.
3. Ask for a quote, then STOP and ask me before anything is bought.
Never ask for or store a private key. To buy, I send the transaction from my own wallet. Cover only works inside each market's price range. This is a demo on testnet: do not promise returns.
More: ${AGENTS_DOC}`;

export const agentPrompt = (api: string) => `You can use Hedgent for me.

${PROMPT_BODY(api)}`;

/** Contents of skills/hedgent/SKILL.md (an Agent Skill: drop the folder in .claude/skills or your agent's skills directory). */
export const skillFile = (api: string) => `---
name: hedgent
description: Use Hedgent, a Hedera testnet market for protecting against price moves, to read markets, price a hedge and show an AI agent's on-chain proof. Use when the user wants to protect a cost or position from a price move, or asks for Hedgent prices, quotes or the agent's decisions.
---

${PROMPT_BODY(api)}
`;

export const SKILL_GITHUB_RAW = 'https://raw.githubusercontent.com/nesu-code/Hedgent/main/skills/hedgent/SKILL.md';
export const SKILL_INSTALL = 'npx skills add nesu-code/Hedgent --skill hedgent';

/** What the button copies: a pointer to the skill, not the skill. The agent reads and follows the file. */
export const skillPrompt = (origin: string) => `Use Hedgent for me. Read ${origin}/skills.md and follow it.
(If that address cannot be reached, read ${SKILL_GITHUB_RAW} instead.)
The Hedgent API is at ${origin}. Ask me before you buy anything, and never ask me for a private key.`;
