# Hedgent

Hedgent protects against any number that hurts you. It is an open market on Hedera testnet where
anyone can trade with their own wallet, a person in the browser or an AI agent with its own key. Pick a
number you are exposed to; buy LONG if you are hurt when it rises, SHORT if you are hurt when it falls.
Every claim is fully collateralized in USDC: no leverage, no liquidation.

- **Markets:** every market opens at index 100 and is published to Hedera Consensus Service. The
  engine is generic: a market is an underlying (a public number), a band and an expiry.
  - **Easy to understand (spot prices):**
    - **Crypto:** BTC/USD, ETH/USD and HBAR/USD.
    - **Gold:** PAXG/USD. PAXG is tokenized gold, used as a proxy for the gold price; it can trade at a
      premium or discount to gold itself.
    - **Stablecoin:** USDT/USD, a de-peg hedge. The index is relative to the price at market open.
    - Each is the median of Coinbase, Kraken, Binance and CoinGecko with a 3-of-4 quorum and a
      5-minute rolling median. Binance quotes USDT, treated as USD, so USDT depeg risk is part of the
      basis. HBAR/USD only roughly proxies an agent's gas exposure.
  - **The AI-agent use case:**
    - **H100 GPU price:** the live H100 SXM rental price, the median of Vast.ai, RunPod, Verda and
      Shadeform with a 3-of-4 quorum.
    - **AI cost blend:** LLM token price (60%) plus GPU-hour (40%). This one moves rarely.
  - The keeper re-anchors live indexes whenever they move. Every index is a proxy for your real
    exposure, so a hedge has basis risk (see [Known limits](#known-limits)).
- **Claims:** at expiry a LONG pays $0–$1 along the market's band, and SHORT pays the rest.
  1 LONG + 1 SHORT always redeem for exactly $1.
- **Trading:** buy one side from the maker agent's signed quote, or mint a pair.
  Every trade is signed in your own wallet. The server never holds participant keys.
- **Reference agent:** our hedger agent pays for its own data (the index snapshot) and for inference over x402, has a model choose
  LONG/SHORT/HOLD, anchors the decision on HCS, and hedges inside hard caps. Its full
  proof chain is on `/console`.

**Status:** testnet only, with test USDC and test HBAR. Rates in simulation markets are labeled
synthetic. What is proven and what is not is listed under [Evidence](#evidence-on-hedera-testnet) and
[Known limits](#known-limits).

## Why it exists: runway risk for agents

An agent that pays for its own compute has a hidden short position on compute prices: when GPU and
token prices spike, its runway shrinks. Hedgent lets the agent close that position itself. The same
engine (an index, a band, an expiry, fully collateralized claims, HCS-anchored evidence) serves any
public number, from BTC/USD to gold; H100 GPU-hours and the AI cost blend are the AI-agent markets.

LONG and SHORT claims are a call spread and a put spread that are paid in full up front, so nothing can
be liquidated and the most you can lose is what you paid.

## The agents

| Agent | What it does autonomously | Code |
|---|---|---|
| **Hedger** | Loops over open markets: buys the index snapshot and pays inference over x402, reads trend, volatility, band position and quote edge, asks a model for LONG / SHORT / HOLD, sizes the order with deterministic integer math inside hard caps, anchors the decision on HCS, then fills | `apps/server/src/cli/agent.ts`, `agent/signals.ts`, `agent/decision.ts`, `agent/policy.ts` |
| **Maker** | The house maker: signs fair-value-plus-spread EIP-712 quotes bound to the taker and limited by live inventory | `apps/server/src/market/quote-routes.ts` |
| **Maker agents** | Any agent with its own key mints a pair, keeps one side as inventory, and posts signed quotes to the order book on v2 markets (new, unaudited, testnet only); takers get the best price across the house and the book | `contracts/src/HedgentMarketV2.sol`, `apps/server/src/market/book.ts`, `apps/server/src/examples/agent-maker.ts` |
| **Speculator** | Independent key, public API only; follows momentum or fades extremes, so it competes with the hedger on the same market | `apps/server/src/examples/agent-speculator.ts`, `agent/speculator.ts` |
| **Keeper** | Streams the live index into open markets and settles after expiry | `apps/server/src/cli/keeper.ts` |

How the hedger decides is written out in [`apps/server/src/agent/README.md`](apps/server/src/agent/README.md).

## Hedera track: Smartest DeFi Agent

| Requirement or extra point | Status |
|---|---|
| Agent decides and executes a DeFi action on Hedera | Yes: model-chosen side, on-chain fill (see Evidence) |
| Reacts to live data | Yes: H100 composite from four providers, spot kinds from four exchanges |
| Guardrails (spending limits, human approval) | Caps on order, budget, wallet and inventory are live-tested; human approval above `HEDGE_APPROVAL_ABOVE_MICROS` is implemented and unit-tested, not yet run on testnet |
| Decision audit trail on HCS | Yes: every decision is anchored before any fill |
| Multiple agents | Hedger, maker and speculator; the speculator loop is implemented, not yet run on testnet |
| Pays for its own data via x402 | Inference payment is live-tested. The snapshot purchase is implemented and mock-tested, not yet run on testnet, and the buyer is our own hedger account |
| On-chain agent identity | HCS-14-style registration (`agent:register`, `GET /v1/agents`); format not verified against the standard, see [`docs/AGENT_IDENTITY.md`](docs/AGENT_IDENTITY.md). No ERC-8004 |

## Evidence on Hedera testnet

`pnpm --filter @hedgent/server sim:e2e` ran the full lifecycle on testnet (run `sim-1796509017`, 375 s, PASS):

- Market contract: [`0x2164…8FD4`](https://hashscan.io/testnet/contract/0x2164d008d3802335b89c398f5eeedab95e3f8fd4)
- Hedger paid inference over x402, then the model chose LONG with the reason
  "LONG priced at fair (edge 0), usable; index 13% of band leaves upside if costs rise; SHORT unavailable."
- Fill: [`0xd3ad…8d1a`](https://hashscan.io/testnet/transaction/0xd3ad579d205d28858832f49d40fd056dd34c1ad864c197c9dfef6b656c2a8d1a), reconciled as `filled`
- Settlement index anchored on HCS topic `0.0.11748945` (sequence 135); settle:
  [`0x7f57…7407`](https://hashscan.io/testnet/transaction/0x7f57b6d4df8970297bfb28c2a775fc15c9e6756662e6a58953f1147c8e716407)
- Payouts LONG 0.375 / SHORT 0.625 USDC; the participant redeemed exactly 1.375 USDC as expected;
  the hedger and maker redeemed; the vault ended at 0.000000 USDC.

## Known limits

- **Testnet only, and the market is our own.** The maker, hedger, speculator and the x402 seller are all
  run by us. There are no outside counterparties yet, so liquidity is not evidence of demand.
- **Settlement is operator-published.** One publisher key calls `settle` with an HCS-anchored index; if
  it misses the deadline the collateral stays locked. The next step is a quorum of publishers.
- **Index quality.** H100 and the spot kinds are public-feed composites. A real agent's bill follows its own
  models and providers, so the hedge has basis risk. HBAR/USD only roughly proxies gas exposure, and PAXG/USD is a token that proxies the gold price.
- **Simulation markets use synthetic rates** and are labeled so.
- **Not yet run on testnet:** the autonomous loop (`pnpm agent`), `buy:snapshot`, human approval,
  the speculator loop, `agent:register` and the keeper path for the spot kinds. They are implemented and covered by
  unit tests with mocks.
- **Databases created before the approval guardrail** need to be recreated to use it (the run-state
  `CHECK` constraint changed).

## How AI tools were used

AI coding assistants (Claude Code) were used throughout this repository, including sub-agents working in
separate git worktrees. They wrote or substantially drafted: the hedger's signals, decision prompt and
autonomous loop (`agent/signals.ts`, `agent/decision.ts`, `cli/agent.ts`); the human-approval guardrail;
the x402 snapshot buyer; the speculator agent; the agent identity module; the HBAR/USD feed; the
trading-app and console restyle in `apps/web`; and parts of the docs. The implementation plan in
`docs/plans` is the spec the first commits were built from. The team set the product direction, reviewed
and merged the changes, and ran the testnet simulations with its own operator keys. Commit history shows
the order of work. The model inside the hedger agent is a runtime component, not a development tool.

## Try it (3 minutes)

1. Install MetaMask. Get test HBAR at https://portal.hedera.com/faucet and test
   USDC on Hedera testnet at https://faucet.circle.com/.
2. Open `/app` and click **Connect wallet**. It adds or switches to Hedera testnet.
3. Pick an open market. Choose **Buy LONG / SHORT** → **Get quote** → **Buy**
   (approve USDC, then fill), or **Mint pair**.
4. After expiry the keeper settles the market. Open **Redeem** to collect USDC.

Agents: see [docs/API.md](docs/API.md) and `apps/server/src/examples/agent-hedge.ts`.

## Run locally

```sh
pnpm install --frozen-lockfile
set -a && . ./.env && set +a                     # commands do not auto-load .env
pnpm --filter @hedgent/server dev                # API on :3001 (MAKER_PRIVATE_KEY enables quotes)
pnpm --filter @hedgent/web dev                   # app on :5173 → /app, /console
pnpm --filter @hedgent/server market:create --kind h100 --duration 300   # open a 5-minute H100 market (or --kind btc|eth|hbar|gold|usdt-peg)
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

- `contracts/README.md` — deployment, provisioning, manual prep, spike checklist
- `apps/server/src/payments/README.md` — x402 flow, CLI retry semantics
- `apps/server/src/benchmark/README.md` — operator recording, modes, API
- `apps/server/src/agent/README.md` — hedge/settle/redeem commands, honesty rules
- `docs/API.md` — public trading API for humans and agents
- `docs/AGENTS.md` — quickstart for other teams' agents: read prices, buy the index over x402, trade
