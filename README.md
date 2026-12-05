# Hedgent

An open market for AI cost risk on Hedera testnet. Anyone can trade with their own
wallet: a person in the browser, or an AI agent with its own key. If your
LLM or GPU bill can spike, buy LONG. If you expect compute to get cheaper, buy
SHORT. Every claim is fully collateralized in USDC: no leverage, no liquidation.

- **Markets:** three kinds, each opening at index 100 and published to Hedera Consensus Service.
  - **H100 GPU price:** the live H100 SXM rental price, the median of Vast.ai, RunPod, Verda and
    Shadeform with a 3-of-4 quorum. It is re-anchored whenever it moves, so prices change through the day.
  - **HBAR/USD:** the price of the gas token, the median of Coinbase, Kraken, Binance and CoinGecko
    (3-of-4 quorum). It shows the market engine is not compute-only. HBAR/USD only roughly proxies an
    agent's gas exposure, since fees are fixed in USD and the exposure depends on how much HBAR it holds.
  - **AI cost blend:** LLM token price (60%) plus GPU-hour (40%). This one moves rarely.
- **Claims:** at expiry a LONG pays $0–$1 along the market's band, and SHORT pays the rest.
  1 LONG + 1 SHORT always redeem for exactly $1.
- **Trading:** buy one side from the maker agent's signed quote, or mint a pair.
  Every trade is signed in your own wallet. The server never holds participant keys.
- **Reference agent:** our hedger agent pays for its own data (the index snapshot) and for inference over x402, has a model choose
  LONG/SHORT/HOLD, anchors the decision on HCS, and hedges inside hard caps. Its full
  proof chain is on `/console`.

**Status:** testnet only, with test USDC and test HBAR. Everything below has run end to end on
Hedera testnet: market creation, maker quotes, wallet fills, mint, keeper settlement,
redemption, and the AI hedger cycle. Rates in simulation markets are labeled synthetic.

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
pnpm --filter @hedgent/server market:create --kind h100 --duration 300   # open a 5-minute H100 market (or --kind hbar)
pnpm --filter @hedgent/server keeper             # stream the H100/HBAR feeds + settle markets after expiry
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
