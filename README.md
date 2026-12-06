# Hedgent

**Protect yourself from a price move. You pay a small amount up front, you cannot be liquidated, and an
AI agent can do it for you.** Hedgent is an open market on Hedera testnet: a person with a wallet in the
browser, or an AI agent with its own key, can trade. Every claim is fully backed by USDC.

## In 30 seconds

Say you pay for GPUs and a price rise would hurt. Pick the H100 rental market, choose **Price rises**, and
Hedgent shows exactly what you get: if the final price ends at $3.69/hour or more you receive $1 per claim,
around $2.96 you receive $0.50, at $2.22 or less you receive $0. You pay about $0.51 per claim now, and that
is the most you can lose. No margin calls and no liquidation. If a price drop is what hurts you, choose
**Price falls** instead. (The technical names are LONG for "rises" and SHORT for "falls".)

A claim only covers prices inside the market's payout range; outside it the payout stops at $0 or $1.

### Real problem

Claude seats cost USD and the rupiah keeps falling: 40 seats x $30 x 12 = $14,400 a year is about Rp 265 million
at 18,400 and Rp 288 million at 20,000. The `usd-idr` market lets you pay about 4.4% of the bill for a capped
hedge that pays USDC if the rupiah weakens. Numbers and limits: [docs/AI_BILL_IDR.md](docs/AI_BILL_IDR.md).

## Markets

Every market tracks one public number, shown as a real price, and settles at a set time. The final price is
published and anchored on Hedera Consensus Service (HCS) so anyone can verify it.

| Easy to understand | The AI-agent use case |
|---|---|
| BTC/USD, ETH/USD, HBAR/USD, gold (PAXG/USD, tokenized gold used as a proxy), USDT/USD (a de-peg hedge): the median of Coinbase, Kraken, Binance, CoinGecko and Hyperliquid, 3-of-5 (BTC, ETH, HBAR, gold; USDT is not listed on Hyperliquid and stays on the first four, 3-of-4; markets created before Hyperliquid was added keep their frozen four sources), 5-minute rolling median | H100 GPU rental price (median of Vast.ai, RunPod, Verda and Shadeform, 3-of-4) and an AI cost blend (60% LLM token price, 40% GPU-hour) |
| **SAUCE/USD** (the token of SaucerSwap, Hedera's main DEX): the median of Kraken, MEXC, CoinGecko and the SaucerSwap API, 3-of-4, after dropping any source more than 10% from the median. A thinner oracle than BTC, see [Known limits](#known-limits) | |
| **USD/IDR** (the rupiah per US dollar, shown as "Rp 18,413"): the median of open.er-api, Frankfurter (ECB), Coinbase and Indodax, 3-of-4 after dropping any source more than 2% from the median; two sources are daily, so the index is smooth but slow. See [docs/AI_BILL_IDR.md](docs/AI_BILL_IDR.md) | |
| **Tail (long-shot) markets**: any price kind with an asymmetric band, `market-create --band-lower-pct 98 --band-upper-pct 140`. The Rises claim opens near $0.05 (best case about 20x) and Falls near $0.95. New, unproven until a market expires | |
| **Threshold markets** ("Will BTC end above $44,000?"): `market-create --kind btc --strike 44000`. The strike is the baseline, the band is the strike plus or minus 0.5%, so Yes pays about $1 above it and No about $1 below. Same settlement path as every other market. New, unproven until a market expires | |
| **Polymarket odds** (hedge a Polymarket bet): the live YES probability of one named market, average of Polymarket Gamma and the CLOB midpoint (2 sources, both from Polymarket, they must agree within 3 points), settles on the odds at expiry, not on the final yes/no outcome | |

Every index is a proxy for your real exposure, so a hedge has basis risk (see [Known limits](#known-limits)).
The market engine is generic: an underlying, a band and an expiry.

## Who pays whom

| Who | Pays | Gets |
|---|---|---|
| **You or your agent** (has a price risk) | A small premium up front, e.g. $5.25 | Up to $10 if the price ends at the top of the range. The most you can lose is the $5.25 |
| **The maker** (takes the other side) | Locks $1 per pair as collateral in the contract | The premium, which includes a ~2% spread over fair value. It loses if the price moves against the side it keeps |
| **Another agent buying our data or a hedge plan** | $0.01 per index snapshot, $0.02 per hedge plan, over x402 | The data or the plan |
| **The protocol** | nothing on v1 and v2 markets. On v3 markets the taker pays a fee of up to 1% on top of the quoted price (0.5% on our test markets) | The fee, sent to a fee recipient we control. It is zero on every earlier market |

So the people who benefit are anyone whose costs or bets move with a price (a GPU renter, a holder, a
Polymarket bettor) and anyone willing to sell that protection for the spread. Today the maker and the data
seller are our own accounts, and revenue from outside parties is **$0**. That is the main thing still unproven.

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

## Evidence on Hedera testnet

All of it ran on Hedera testnet with test tokens.

- **Full lifecycle** (`pnpm --filter @hedgent/server sim:e2e`, run `sim-1796509017`, PASS): deploy, quote, mint,
  fill, x402 inference, model decision, settle, redeem. Market
  [`0x2164…8FD4`](https://hashscan.io/testnet/contract/0x2164d008d3802335b89c398f5eeedab95e3f8fd4);
  fill [`0xd3ad…8d1a`](https://hashscan.io/testnet/transaction/0xd3ad579d205d28858832f49d40fd056dd34c1ad864c197c9dfef6b656c2a8d1a);
  settle [`0x7f57…7407`](https://hashscan.io/testnet/transaction/0x7f57b6d4df8970297bfb28c2a775fc15c9e6756662e6a58953f1147c8e716407);
  the participant redeemed exactly 1.375 USDC and the vault ended at 0.
- **Autonomous hedger loop** (`pnpm --filter @hedgent/server agent`), H100 market with an exposure profile:
  two cycles chose HOLD with an auditable reason; the next cycle chose SHORT ("SHORT available at 2% edge,
  within normal insurance cost; index mid-band with ample time, so hedge the declared exposure now.") and the
  order filled: [`0x7b1f…6691`](https://hashscan.io/testnet/transaction/0x7b1f0f65c49cf4bee6d98327bdd00f0de9359043dcd503b75abbabc0dbd26691).
  Decisions are anchored on HCS topic [`0.0.11748945`](https://hashscan.io/testnet/topic/0.0.11748945); the
  Runway panel showed 1 of 5 target claims covered. The index data was bought over x402
  ([`0.0.7162784-1796512792-945889797`](https://hashscan.io/testnet/transaction/0.0.7162784-1796512792-945889797), $0.01).
- **Hedge Advisor:** an unpaid request returns 402; a paid one ($0.02 over x402,
  [`0.0.7162784-1796513192-934861226`](https://hashscan.io/testnet/transaction/0.0.7162784-1796513192-934861226))
  returned a plan for two exposures. The payer was our own account.
- **Permissionless maker (contract v2):** BTC market `btc-v2-1h`
  [`0xa2E1…4046`](https://hashscan.io/testnet/contract/0xa2e134614fff00c64259d131beb5e14bdd994046). A separate
  account posted two-sided quotes to the order book and a different wallet bought one LONG from it at $0.5165:
  [`0x24ca…0e05`](https://hashscan.io/testnet/transaction/0x24caee476cdbfbe35ed0eab32e884e62aa821b71c7a1c4e0f99d9a0040280e05).

- **Keeper settlement on v2:** BTC market `btc-v2-s4`
  [`0x9d4A…eD73`](https://hashscan.io/testnet/contract/0x9d4aee6c020e011678f1a905f24ea38646c7ed73) was settled by the
  keeper after expiry: settle tx [`0x07c8…8d38`](https://hashscan.io/testnet/transaction/0x07c84eea88cdf4d9f1155c28dfde36716d182e0cc5172fca9e9470099ea38d78).
- **Open markets for the demo (created, not yet expired):** BTC `btc-v2-demo3`
  [`0x888e…7406`](https://hashscan.io/testnet/contract/0x888e2b68b22c9f6fab8102bc73fa7fbd0ab27406), Polymarket odds
  `pm-h100-jan27` [`0xB1E7…a6e0`](https://hashscan.io/testnet/contract/0xb1e7b8f1946276effb70dbcd47f5cc0ecd91a6e0),
  HBAR `hbar-v2-7d` [`0xA63A…70A8`](https://hashscan.io/testnet/contract/0xa63a95ec05cbdf2efad07bb1ad55ca99ebe570a8).

## Related work

Capped, fully backed claims on a GPU rental price are not unique to us. At the Monad Metropolis hackathon,
**PIRY** ([repo](https://github.com/Cassxbt/piry)) sells capped long and short claims on the H100 rental price
("a hedge that can't liquidate you") and **Agate** ([repo](https://github.com/s0nderlabs/agate)) runs monthly H100
price markets with an MCP server for agents; both were Track 1 winners. The payoff shape (a linear ramp between
two prices, 1 long + 1 short = $1) is the same family as ours. Facts here are from their public READMEs.

What Hedgent adds: an agent that pays for its own data over x402 and decides under hard caps, with every decision
anchored on Hedera Consensus Service before it acts; markets beyond GPUs (crypto spot and Polymarket odds); a
permissionless maker order book on contract v2; and an Advisor other agents can pay for. What they have that we
do not: Chainlink CRE settlement, Kuru order books for secondary trading, and passkey sign-in with no wallet.

## Known limits

- **Testnet only, and the market is mostly ours.** The house maker, hedger, Advisor and the x402 seller are run
  by us, and the only second maker and buyer were our own test accounts. There are no outside users yet, so
  activity is not evidence of demand.
- **Settlement is operator-published on v1 and v2.** One publisher key calls `settle` with an HCS-anchored price; if it
  misses the deadline the collateral stays locked.
- **Contract v3 is new and unaudited.** It adds an M-of-N publisher quorum that anyone can relay, `voidMarket()`
  after a missed deadline (every claim pays $0.50, so nothing stays locked) and a taker fee. The quorum is 2-of-3
  with three keys **we control**, so it is a mechanism, not yet independent trust: it removes a single point of
  failure and a single signature, but not our control of the data. Real independence needs outside publishers.
  The fee goes to an account we control.
- **Contract v2 is new and unaudited.** It was proven with one live fill and one keeper settlement
  (`btc-v2-s4`); v1 markets are unchanged. Our first v2 market (`btc-v2-1h`) was never settled because the
  keeper read it as a v1 contract; its collateral is locked. The bug is fixed and covered by the second market.
- **Index quality.** The feeds are composites of public sources. A real agent's bill follows its own models and
  providers, so a hedge has basis risk. HBAR/USD only roughly proxies gas exposure, and PAXG/USD is a token
  that proxies the gold price.
- **Tail and threshold markets are new.** They reuse the v2 contract unchanged (only the band and the
  baseline differ), are covered by unit tests, and have not yet run through expiry and settlement on testnet.
  A tail claim is a long shot: the cheap side loses its whole price most of the time. A threshold market is
  narrow on purpose, so it pays about $1 or $0 and the price near the strike decides it; fair values sit near
  $0 or $1 whenever the price is more than the band away from the strike.
- **The SAUCE oracle is thinner than BTC.** SAUCE trades roughly $0.2M a day. Four sources (Kraken, MEXC,
  CoinGecko, SaucerSwap) give a 3-of-4 quorum with a 10% outlier cut, but the SaucerSwap price comes from
  on-chain DEX pools and CoinGecko aggregates venues that include them, so the sources are not fully
  independent, and a pool can be pushed around with enough capital. The cut limits a single bad source, not
  a coordinated move.
- **Coverage stops at the band.** A claim pays between the lower and upper price of its market and not beyond.
- **Not yet run on testnet:** the speculator loop, a v3 market created through the app's own database, and settlement of the 7-day tail, SAUCE, USDC, USD/IDR, HBAR, Polymarket and H100 markets (a 5-minute Polymarket market and a 5-minute threshold market were settled by the keeper; BTC v2 settlement was proven earlier). The 7-day markets expire days from now.
- **Simulation markets use synthetic rates** and are labeled so.
- **Databases created before the approval guardrail** need to be recreated to use it (the run-state `CHECK`
  constraint changed).

## How AI tools were used

AI coding assistants (Claude Code) were used throughout this repository, including sub-agents working in
separate git worktrees. They wrote or substantially drafted: the hedger's signals, decision prompt, exposure
profile and autonomous loop; the human-approval guardrail; the x402 data buyer and the open data route; the
Hedge Advisor; the speculator and the maker agent; contract v2 and the order book; the agent identity module;
the spot-price feeds; the price-first display, Protect flow, markets pages, docs page and console in
`apps/web`; and parts of the docs. The implementation plan in `docs/plans` is the spec the first commits were
built from. The team set the product direction, reviewed and merged the changes, and ran the testnet runs with
its own operator keys. Commit history shows the order of work. The model inside the hedger and the Advisor is a
runtime component, not a development tool.

## Try it (3 minutes)

1. Install MetaMask. Get test HBAR at https://portal.hedera.com/faucet and test
   USDC on Hedera testnet at https://faucet.circle.com/.
2. Open `/markets`, pick an open market, then **Trade this market**. Click **Connect wallet**; it adds or
   switches to Hedera testnet.
3. In **Protect**, choose what worries you (**Price rises** or **Price falls**), enter how much to protect, and
   follow **Get a quote**, **Approve USDC**, **Confirm purchase**. The panel shows what you receive at each
   final price. (**Advanced** buys claims directly; **Mint pair** locks $1 for one of each side.)
4. After expiry the keeper settles the market. Open **Redeem** to collect USDC.
5. Not sure what a word means? Open **Docs** in the header.

Agents: see [docs/AGENTS.md](docs/AGENTS.md) and [docs/API.md](docs/API.md).

## Run locally

```sh
pnpm install --frozen-lockfile
set -a && . ./.env && set +a                     # commands do not auto-load .env
pnpm --filter @hedgent/server dev                # API on :3001 (MAKER_PRIVATE_KEY enables quotes)
pnpm --filter @hedgent/web dev                   # app on :5173 → /app, /console
pnpm --filter @hedgent/server market:create --kind h100 --duration 300   # open a 5-minute H100 market (or --kind btc|eth|hbar|gold|usdt-peg, or --kind polymarket --pm-slug <slug>)
pnpm --filter @hedgent/server keeper             # stream the live feeds + settle markets after expiry
pnpm --filter @hedgent/server sim:e2e            # full lifecycle on testnet in ~5 min
```

## Prerequisites

- Node.js >= 24 (uses `node:sqlite`)
- pnpm 10.33.2 (`corepack enable` if needed)
- Foundry (`forge`, `cast`) for the contracts workspace

Run `pnpm install --frozen-lockfile` from the repository root.

## Layout

```
contracts/        HedgentMarket — HTS-backed single-series LONG/SHORT market
apps/server/      Hono API: markets, maker quotes, positions, benchmark index,
                  HCS anchors, x402 inference, proof; operator CLIs (market:create,
                  keeper, hedge agent), sim:e2e; examples/ has external agents
                  (hedger, competing speculator: pnpm agent:speculator)
apps/web/         landing (/), trading app with wallet connect (/app),
                  agent proof console (/console)
packages/shared/  shared constants
docs/API.md       public trading API
```

## Configuration

Use `.env.example` as a template for local environment variables. The commands
read the process environment; they do not auto-load a root `.env`. Export the
variables needed by each command before running it. Blank payment settings
disable their routes; partial settings fail at startup.

- **Never commit or share private keys.** Signature artifacts are written
  under a gitignored `signatures/` directory; the SQLite DB lives under the
  gitignored `data/` directory.
- Server-run secrets (OpenAI key, route token) and operator keys
  (`HEDGER_PRIVATE_KEY`, `PUBLISHER_PRIVATE_KEY`, `MAKER_PRIVATE_KEY`,
  `HCS_PRIVATE_KEY`) are separate identities — do not reuse or colocate them
  beyond a local testnet operator machine.
- The CLIs and the server share the same state: set the same
  `HEDGENT_DB_PATH` (or use the default `data/hedgent.sqlite`) for both.
- The x402 price is what the buyer pays Hedgent. The LLM provider bills the operator separately.

### TokenRouter

Recommended provider for the current smoke test. Base API
`https://api.tokenrouter.com/v1`; the requested model is
[`deepseek/deepseek-v4.1-flash-1017-free`](https://www.tokenrouter.com/models/deepseek/deepseek-v4.1-flash-1017-free/).
Store and export locally — never in versioned files:

```
LLM_PROVIDER=tokenrouter
TOKENROUTER_API_KEY=
INFERENCE_MODEL=deepseek/deepseek-v4.1-flash-1017-free
DECISION_MODEL=deepseek/deepseek-v4.1-flash-1017-free
```

The free upstream is separate from Hedgent's x402 payments, can be capacity
limited, and must never be described as upstream spend. The exact requested
model ID is always sent; there is no fallback or substitution.

GLM-5.3-Flash defaults to a 512-token completion limit because reasoning
counts toward it. Set `LLM_MAX_OUTPUT_TOKENS` to override the completion
limit for both inference and decisions; omit it to keep the defaults.

### Heurist

The default LLM provider is OpenAI. To use the Heurist gateway
(`https://llm-gateway.heurist.xyz/v1/chat/completions`,
[docs](https://docs.heurist.ai/llm-gateway/endpoint)) instead, store and
export these locally — never in versioned files:

```
LLM_PROVIDER=heurist
HEURIST_API_TOKEN=
INFERENCE_MODEL=mistralai/mistral-small-24b-instruct
DECISION_MODEL=mistralai/mistral-small-24b-instruct
```

`.env.example` should always stay blank for secrets — credentials never go
into versioned files. No live provider call has been made from this repo.
Paid inference requires nonzero completion-token usage in provider responses;
confirm your account/model reports it before entering the paid workflow.

## Run order

1. **Contracts** — follow `contracts/README.md` exactly: build, deploy with
   `forge create --chain 296`, `provisionClaims()`, then verify token
   treasury/supply-key/no-admin-keys on the mirror **before any funding**.
   Manual prep (associations, exact mints, approvals) is documented there; no
   CLI ever creates approvals.
2. **Benchmark** — record an operator observation:
   `pnpm --filter @hedgent/server publish:index input.json` (see
   `apps/server/src/benchmark/README.md`). `live` mode means an operator-
   recorded current reading; `replay` is explicitly-marked historical data
   and never evidences real cost movement.
3. **Server** — `pnpm --filter @hedgent/server dev` serves the API on
   port 3001. Read endpoints (`/v1/index`, `/v1/index/evidence/:hash`,
   `/v1/proof/:seriesId`) need no payment or HCS credentials.
4. **Private admin commands** (operator machine only, never the public server):
   - `pnpm --filter @hedgent/server pay:inference <uuid>` — pay one job
   - `pnpm --filter @hedgent/server quote LONG|SHORT ... ` — maker quote signing
   - `pnpm --filter @hedgent/server market hedge|reconcile|settle|redeem|reconcile-action ...`

   See `apps/server/src/agent/README.md` and `apps/server/src/payments/README.md`.

## Sizing honesty

The backend multiplies the paid inference amount by `riskBps / 10_000`, then
applies the budget and order limits. If the result cannot buy one whole
claim, the backend places no order. One USDC backs one LONG/SHORT pair;
each quote sets its own premium in micro-USDC per claim.

## Testing

- Server unit/integration tests: `pnpm --filter @hedgent/server test`
- Contract tests (mock-level only): `forge test --root contracts`

## E2E testnet checklist

- [x] native HTS mint/burn/transfer of the market (provision, mintPair, fill, redeem)
- [x] HCS publish → anchored snapshot visible at `/v1/index`
- [x] pay:inference → 402 → settle → fulfilled receipt
- [x] quote → hedge → reconcile FILLED with exact event match
- [x] publish observation in window → settle → reconcile-action CONFIRMED
- [x] redeem → reconcile-action CONFIRMED → bill comparison on `/v1/proof/:seriesId`
- [x] browser wallet: quote → approve → fill, mint pair, positions
- [x] snapshot buyer exactly-once persistence, no second payment, and the
      purchase shown in `/v1/proof/:seriesId` (mocked rail and fetch in
      `test/snapshot-buyer.test.ts`, `test/proof-data-purchase.test.ts`)
- [ ] live testnet snapshot purchase via `pnpm --filter @hedgent/server buy:snapshot <evidenceHash>`
      and an agent cycle that buys before hedging: implemented, not yet run on testnet
      (the buyer is the hedger account, so this is not an independent outside buyer)

## Documentation map

- [`JUDGES.md`](JUDGES.md) — verify the evidence in 3 minutes: Hedera links, a mirror-node check, open markets, what is real
- [`docs/DEMO.md`](docs/DEMO.md) — the demo video script and Q&A prep
- `contracts/README.md` — deployment, provisioning, manual prep, spike checklist
- `apps/server/src/payments/README.md` — x402 flow, CLI retry semantics
- `apps/server/src/benchmark/README.md` — operator recording, modes, API
- `apps/server/src/agent/README.md` — hedge/settle/redeem commands, honesty rules
- `docs/API.md` — public trading API for humans and agents
- `docs/AGENTS.md` — quickstart for other teams' agents: read prices, buy the index over x402, trade
- `docs/MCP.md` — MCP server: eight read-only tools for any MCP client
