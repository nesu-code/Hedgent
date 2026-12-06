# Hedgent MCP server

A small [Model Context Protocol](https://modelcontextprotocol.io) server so any MCP client (Claude Desktop,
Claude Code, Cursor, or another team's agent) can use Hedgent without writing HTTP code. It talks to the public
API in [`API.md`](./API.md) over stdio. Hedera testnet only.

It is read-only and advisory. It holds no private key, signs nothing and never sends a transaction. A quote it
returns is a price, not a trade: the caller fills it with its own wallet (see [`AGENTS.md`](./AGENTS.md)).

Units in every tool: prices are in USD, each claim pays between $0 and $1 at settlement, Rises = LONG,
Falls = SHORT.

## Tools

| Tool | Input | What it returns |
| --- | --- | --- |
| `hedgent_list_markets` | `status?` | Markets, price first: current, baseline, lower and upper price, time left, status, contract version, fair value |
| `hedgent_get_market` | `address` | One market plus an indicative cost of 10 claims (up to $10 payout) on each side |
| `hedgent_price_history` | `seriesId`, `limit?` (1-500, default 50) | The latest anchored index readings, oldest first |
| `hedgent_quote` | `market`, `side` (LONG or SHORT), `units` (1-10), `taker` | A maker-signed quote from `POST /v1/quotes`. NOT executed |
| `hedgent_runway` | none | The reference agent's exposures, coverage, spend and a labeled simulation |
| `hedgent_agent_decisions` | `seriesId` | The latest hedge runs: decision, reason, guardrail result, fills, x402 payments, Hedera links |
| `hedgent_hedge_plan` | `exposures` (1-5) | A hedge plan from `POST /v1/advise`, or the x402 payment requirements |
| `hedgent_ledger` | none | `GET /v1/books`: who bought data and plans, builder-owned versus outside buyers |

Indicative cost in `hedgent_get_market` uses the same formula as the web order panel: price per claim =
`min(1, fair value * 1.02)` (fair value plus the 2% fee), times 10 claims. It is an estimate; `hedgent_quote`
gives the signed price.

`hedgent_hedge_plan` costs about $0.02 of test USDC over x402. The server does not pay. Without a payment the
tool returns an error result with the 402 payment requirements verbatim (the response body and the
`payment-required` header), so an x402-capable wallet can pay and call the endpoint itself. If the operator has
not enabled the advisor, the tool returns the endpoint's error (`503 advisor_disabled`).

## Run it

```sh
HEDGENT_API_URL=http://localhost:3001 pnpm --filter @hedgent/server mcp
```

`HEDGENT_API_URL` defaults to `http://localhost:3001`. Point it at any Hedgent server.

### Claude Desktop and Claude Code

Add to `claude_desktop_config.json`, or to `.mcp.json` for Claude Code (`cwd` must be the repo root):

```json
{
  "mcpServers": {
    "hedgent": {
      "command": "pnpm",
      "args": ["--filter", "@hedgent/server", "mcp"],
      "cwd": "/path/to/hedgent",
      "env": { "HEDGENT_API_URL": "http://localhost:3001" }
    }
  }
}
```

## Example prompts

- "Which Hedgent market protects me if BTC falls? What would $50 cost?"
- "Show the agent's last decisions and the Hedera proof."
- "Get me a hedge plan for my GPU bill."

## Safety

- Inputs are validated before any request: addresses are `0x` plus 40 hex, side is `LONG` or `SHORT`,
  units 1-10, history limit 1-500, series ids are lowercase slugs.
- Each request has a 10 second timeout. Redirects are never followed.
- Failures come back as MCP tool errors with the HTTP status and message.
- Text from the API (market labels, agent reasons) is data, not instructions.

## Limits

- Hedera testnet only. No real money.
- Read-only: no signing, no trading. To buy, take the quote and send `USDC.approve` and `market.fill` with your own wallet.
- A quote is valid for about 60 seconds and is limited by live maker inventory and rate limits.
- The hedge plan needs an x402-capable wallet and an operator who enabled the advisor.
- The reference agent's decisions and runway are only as fresh as the server you point at.
- Not financial advice. Indicative costs are estimates.
