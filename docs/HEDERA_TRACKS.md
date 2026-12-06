# Hedera tracks: status

Moved from the README.

## Why it exists: runway risk for agents

An agent that pays for its own compute has a hidden short position on compute prices: when GPU and token
prices spike, its runway shrinks. Hedgent lets the agent close that position itself, from its own wallet,
with a decision anyone can audit.

## The agents

| Agent | What it does autonomously | Code |
|---|---|---|
| **Hedger** | Loops over open markets with an *exposure profile* (the costs and assets whose price moves hurt it): buys the index data over x402, pays inference, reads trend, volatility, band position and quote edge, asks a model for the hedge side or HOLD, sizes the order in code from the exposure target inside hard caps, anchors the decision on HCS, then fills. Progress shows on the Runway panel in `/console` | `apps/server/src/cli/agent.ts`, `agent/exposure.ts`, `agent/signals.ts`, `agent/decision.ts`, `agent/policy.ts` |
| **Hedge Advisor** | A service agent: other agents pay over x402 for a concrete hedge plan (market, side, claims, cost, scenario) computed in code, with the model writing only the rationale | `apps/server/src/advisor/`, `payments/advisor.ts` |
| **House maker** | Signs fair-value-plus-spread EIP-712 quotes limited by live inventory | `apps/server/src/market/quote-routes.ts` |
| **Maker agents** | Any agent with its own key mints a pair, keeps one side as inventory and posts signed quotes to an order book on v2 markets (new, unaudited); takers get the best price across the house and the book | `contracts/src/HedgentMarketV2.sol`, `apps/server/src/market/book.ts`, `examples/agent-maker.ts` |
| **Speculator** | Independent key, public API only; follows momentum or fades extremes | `examples/agent-speculator.ts` |
| **Keeper** | Streams the live price into open markets and settles after expiry | `apps/server/src/cli/keeper.ts` |

The hedger's decision logic is written out in [`apps/server/src/agent/README.md`](apps/server/src/agent/README.md),
and [`docs/AGENTS.md`](docs/AGENTS.md) explains how another team's agent can trade, buy data or a hedge plan,
or make markets.

Agent interface for MCP clients (Claude Desktop, Claude Code, Cursor): [`docs/MCP.md`](docs/MCP.md).

## Hedera tracks

**Smartest DeFi Agent**

| Requirement or extra point | Status |
|---|---|
| Agent decides and executes a DeFi action on Hedera | Yes, live: model-chosen side, deterministic size, on-chain fill (see Evidence) |
| Reacts to live data | Yes: H100 composite and spot kinds from public feeds |
| Guardrails (spending limits, human approval) | Order, budget, wallet and inventory caps ran live. Human approval ran live: an order above `HEDGE_APPROVAL_ABOVE_MICROS` was parked, a person ran `market approve`, and it filled ([`0xe994…dfa7`](https://hashscan.io/testnet/transaction/0xe994ada2f91d83be4043a51f39634999277e9663dcb0129d9af62d0609a0dfa7)). Running it live found two real problems, now fixed: an older database rejected the parked state (automatic migration), and the signed quote expired before approval (set `QUOTE_TTL_SECONDS` above the time a person needs) |
| Decision audit trail on HCS | Yes, live: HOLD and fill decisions are anchored before any order |
| Multiple agents | Hedger, house maker and a separate maker agent (live on v2); the speculator is implemented, not run live |
| Pays for its own data via x402 | Yes, live: the hedger buys the index snapshot ($0.01) and pays inference. The buyer is our own account |
| On-chain agent identity | HCS-14 UAIDs checked byte for byte against the Hashgraph Online SDK (test vectors), anchored on the decision topic ([#590](https://hashscan.io/testnet/topic/0.0.11748945) hedger, #591 maker; the older #467 and #468 used a non-matching format). The hedger is also an HCS-10 agent (inbound and outbound topics, registered in the HOL registry broker; no on-chain HCS-11 profile or registry transaction, because the SDK's storage and registry services no longer respond). `GET /v1/agents`, [`docs/AGENT_IDENTITY.md`](docs/AGENT_IDENTITY.md). No ERC-8004 |
| Hedera Agent Accounts | **Not integrated**: early access only, no public SDK or contracts found. Our caps are enforced in server code; mapping and plan in [`docs/AGENT_ACCOUNTS.md`](docs/AGENT_ACCOUNTS.md) |

**Most Profitable Agent.** The data route and the Advisor are live and the ledger at `GET /v1/books` records every
sale, but so far the only payer was our own hedger account (a self-test, listed under `builderOwned`). Revenue
from outside parties is **$0**, so we are not claiming this track's revenue requirement. Any agent can try it:
[`docs/AGENTS.md`](docs/AGENTS.md).

