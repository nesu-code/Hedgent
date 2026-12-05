# Hedgent

Backend MVP for the Hedgent hackathon build: a cost-risk market where an AI
agent hedges inference cost exposure with bounded, fully collateralized
LONG/SHORT positions on a benchmark index, on Hedera testnet — with x402-paid
inference, HCS-anchored benchmark evidence, and a read-only public proof chain.

**Status:** no project deployment, payment, or hedge has been submitted to
testnet yet. Local tests use mocks and cannot prove native HTS behavior. The
funded testnet checklist below is still open. The web app is outside this scope.

## Prerequisites

- Node.js >= 24 (uses `node:sqlite`)
- pnpm 10.33.2 (`corepack enable` if needed)
- Foundry (`forge`, `cast`) for the contracts workspace

Run `pnpm install --frozen-lockfile` from the repository root.

## Layout

```
contracts/        HedgentMarket — HTS-backed single-series LONG/SHORT market
apps/server/      Hono backend: paid inference, benchmark index, HCS anchors,
                  hedge CLI, snapshot pilot, proof endpoints
packages/shared/  shared constants
apps/web/         static scaffold preview (not in current scope)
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

## Full E2E testnet checklist (not yet performed)

- [ ] funded spike: native HTS mint/burn/transfer behavior of the market
- [ ] HCS publish → anchored snapshot visible at `/v1/index`
- [ ] pay:inference → 402 → settle → fulfilled receipt, repeat no double-charge
- [ ] quote → hedge → reconcile FILLED with exact event match
- [ ] publish observation in window → settle → reconcile-action CONFIRMED
- [ ] redeem → reconcile-action CONFIRMED → bill comparison on `/v1/proof/:seriesId`
- [ ] external buyer snapshot purchase (x402 SDK independent buyer; the
      private `pay:inference` CLI is inference-only and not usable for
      snapshots — `signChallenge` in `src/payments/x402.ts` is the buyer seam)

## Documentation map

- `contracts/README.md` — deployment, provisioning, manual prep, spike checklist
- `apps/server/src/payments/README.md` — x402 flow, CLI retry semantics
- `apps/server/src/benchmark/README.md` — operator recording, modes, API
- `apps/server/src/agent/README.md` — hedge/settle/redeem commands, honesty rules
