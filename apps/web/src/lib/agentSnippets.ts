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
