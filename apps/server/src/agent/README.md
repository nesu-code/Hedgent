# Executable hedge + settlement (private operator commands)

Testnet hedge lifecycle. The commands below are the audited one-shot steps. The
autonomous loop (`pnpm --filter @hedgent/server agent`) runs them on a schedule:
per open market it fetches quotes, keeps a USDC allowance capped at one order,
buys the current index snapshot over x402 (`buy-snapshot`), pays x402 inference, then runs `market hedge` and `market reconcile`. The decision is pinned to the purchased snapshot via
`HEDGE_SNAPSHOT_EVIDENCE_HASH`, with the same freshness and anchor checks. It adds no
new way to move funds, so every guard below still applies. Nothing retries a
fill or a payment blindly, and nothing auto-sells.

## How the agent decides

1. **Signals** (`signals.ts`): from the anchored index history, the band, the
   clock and the quotes on offer it computes band position, trend, step
   volatility, time to expiry, fair value per claim and each quote's edge over
   fair. Pure functions, no I/O.
   For btc, eth, hbar and gold the prompt also gets one read-only line of
   Hyperliquid perp positioning (funding per hour and annualised, open interest
   in USD, mark vs oracle gap), from `perp-context.ts`: 4s timeout, cached 60s,
   omitted on any failure. It is context for the model only, not a settlement
   input, not sized on, and not in the decision schema.
2. **Decision** (`decision.ts`): the model sees only those public signals (plus the optional perp line) and
   returns `{side, reason}` with side `LONG`, `SHORT` or `HOLD`. A quote priced well
   above fair is a poor hedge, so HOLD is a first-class answer.
3. **Sizing** (`policy.ts`): deterministic integer math, never the model. The
   paid inference bill times `HEDGE_RISK_BPS`, capped by per-order spend, the
   series budget, wallet balance, quote size and maker inventory. With an exposure
   profile the exposure's remaining target replaces the bill-proportional rule
   (`sizingBillBasis`), and every other cap still applies.
4. **Anchor then act**: the exact `{side, units}` is anchored on HCS before the
   fill; if any input moves in between, the run is rejected.

## Configuration

| Variable | Meaning |
|---|---|
| `HEDGER_PRIVATE_KEY` | raw lowercase `0x` + 64 hex; ECDSA key whose EVM address must match the mirror-node `evm_address` of `INFERENCE_PAYER_ID` (same account as x402 payer) |
| `PUBLISHER_PRIVATE_KEY` | raw lowercase `0x` + 64 hex; must match the contract `publisher` |
| `HEDGENT_MARKET_ADDRESS` | deployed market EVM address |
| `HEDGE_RISK_BPS` | 1..10000 — share of the paid inference bill exposed |
| `HEDGE_BUDGET_MICROS` | total series budget cap |
| `HEDGE_MAX_ORDER_MICROS` / `HEDGE_MAX_ORDER_UNITS` | per-order caps |
| `QUOTE_TTL_SECONDS` | (backend) signed quote lifetime, default 60. A human approval must finish inside it, or the fill reverts on-chain with `QuoteExpired` (nothing is lost). Use 600 when approvals are manual |
| `HEDGE_SERIES` | optional: only run the loop for this series id (for example `h100-7d`); every market in the loop costs a paid snapshot and an inference call |
| `HEDGE_APPROVAL_ABOVE_MICROS` | optional human-approval threshold; an order whose total exceeds it is parked for `market approve`. Unset = disabled |
| `DECISION_MODEL` + provider key | decision seam (side selection); provider per `LLM_PROVIDER` (`openai`/`heurist`/`tokenrouter`), key `OPENAI_API_KEY`/`HEURIST_API_TOKEN`/`TOKENROUTER_API_KEY` |
| HCS env (`HCS_ACCOUNT_ID`/`HCS_PRIVATE_KEY`/`HCS_TOPIC_ID`) | decision anchoring; required before any fill |
| `MAKER_PRIVATE_KEY` | quote signing only (`quote` CLI); must match contract `maker` — never used to move funds |

Sizing inputs are re-verified on-chain (quote signature recovery against the
contract `hashQuote`, nonce unused, deadline, maker claims inventory, hedger
collateral min(balance, allowance)). Approvals are never created by the CLI —
prepare them manually as a separate deliberate step.

## Commands

```sh
pnpm --filter @hedgent/server quote LONG|SHORT <maxUnits> <unitPriceMicros> <validUntil> <nonce> <taker> > quotes.json
pnpm --filter @hedgent/server market hedge <seriesId> <jobId> <quotes.json>
pnpm --filter @hedgent/server market approve|deny <jobId>   # see Human approval
pnpm --filter @hedgent/server market reconcile <jobId>
pnpm --filter @hedgent/server market settle <seriesId> <evidenceHash>
pnpm --filter @hedgent/server market reconcile-action settle:<seriesId>
pnpm --filter @hedgent/server market redeem <jobId>
pnpm --filter @hedgent/server market reconcile-action redeem:<jobId>
```

`quote` signs one taker-bound EIP-712 quote and prints a one-element JSON
array; combine two runs' output into the final file manually. It validates
chain id 296, initialized market, maker key match, unused nonce, and
`chainTime < validUntil < expiry` before signing. It never creates approvals:
maker claim approval, exact collateral minting, hedger USDC and redeem
allowances are manual steps in `contracts/README.md`.

`quotes.json`: array of 1–2 signed quotes with distinct sides and nonces:
`{side,maxUnits,unitPriceMicros,validUntil,nonce,taker,signature}` — integers
as canonical decimal strings, 65-byte lowercase hex signature.

## Flow honesty

- `hedge` consumes a FULFILLED inference payment, re-confirmed on the mirror
  node before the model call. The AI chooses only the side; sizing is the pure
  deterministic policy. The exact `{side, units}` is HCS-anchored before
  broadcast; if any input changes between anchoring and signing the run is
  rejected — the anchor never reports one size while another is filled.
- Tx hash + sender nonce are persisted BEFORE broadcast. Any uncertain
  broadcast stays SUBMITTED; `reconcile` reads the receipt by exact hash only.
  Pending/missing receipts fail closed — budget stays committed. A reverted
  receipt marks REVERTED (job can never be replayed). A successful receipt
  without the exact matching TradeFilled event stays unresolved.
- `settle`/`redeem` use the same exactly-once `market_actions` table:
  reserved before signing, no blind retry, confirmed only by decoding the
  exact event from the receipt.
- Locked states (DECIDING/RESERVED/SUBMITTED) are never auto-cleared.

## Human approval

With `HEDGE_APPROVAL_ABOVE_MICROS` set, a sized order whose total exceeds it is
not filled. The run parks in `PENDING_APPROVAL` with the model decision and the
exact side/units/total/quote nonce, a decision is HCS-anchored with outcome
`pending_approval`, and `hedge` prints `{jobId,outcome:"pending_approval"}`.
The paid job is not burned and the parked run holds no budget or lock.

```sh
pnpm --filter @hedgent/server market approve <jobId>   # PENDING_APPROVAL -> APPROVED (idempotent)
pnpm --filter @hedgent/server market deny <jobId>      # -> REJECTED, reason "human denied" (terminal)
pnpm --filter @hedgent/server market hedge <seriesId> <jobId> <quotes.json>   # fills an approved job
```

`approve`/`deny` fail for any job not awaiting approval. Re-running `hedge` on
an approved job skips the model and uses the stored side, then revalidates
everything as a fresh run (payment, snapshot freshness, market, quote,
inventory, budget, simulation). If the evidence hash, quote nonce, units or
total differ from what was approved, the run is REJECTED fail-closed. Approve
before the snapshot goes stale or the run will be rejected; the autonomous
`agent` loop logs `pending_approval` and moves on. `GET /v1/proof` shows
`approval.status` as `pending`, `approved` or `denied`.

## Exposure profile

Optional. Without it the agent behaves exactly as described above. With it, the
agent hedges the operator's whole declared cost/asset risk instead of one bill.

`HEDGENT_EXPOSURES_FILE` (default `<repo>/data/exposures.json`; a missing file
means "not configured", never an error) holds a JSON array, see
`docs/exposures.example.json`:

```json
{ "id": "hbar-treasury", "label": "HBAR treasury", "valueUsd": 5000,
  "hurtsWhen": "down", "hedgeRatioPct": 40, "kind": "hbar-usd" }
```

`kind` is a market's `underlying.kind` from `/v1/markets` (`gpu`,
`ai-cost-blend`, `hbar-usd`, `btc-usd`, `eth-usd`, `usdt-usd`, `paxg-usd`, `sauce-usd`, `usd-idr`, `polymarket`).
For `usd-idr`, `valueUsd` is the USD amount at risk (a bill paid in dollars by a rupiah budget), `hurtsWhen: up`
(rupiah weaker) buys Rises, and the band only covers rupiah moves between its edges.
A `polymarket` exposure also needs `"slug"`, the Polymarket market it is on, because several
Polymarket markets can be open at once; it hedges only the open market with that slug. Example:
YES shares that lose value when the odds fall are `hurtsWhen: down`, which buys Falls.
`hurtsWhen` is `up` or `down`, `hedgeRatioPct` is 1..100, `valueUsd` is > 0.
Validation is strict: unknown keys, duplicate ids or non-finite numbers
are rejected. An invalid file makes the loop skip hedging for that pass and
makes `GET /v1/runway` answer 500.

Sizing is a pure function (`exposure.ts`):

- side: `hurtsWhen: up` -> LONG (a cost that rises with the index), `down` -> SHORT
  (an asset that loses value when the index falls)
- `targetUnits = floor(valueUsd * hedgeRatioPct/100 * bandWidthIndexPoints/100)`,
  where the width is `upper - lower` in index points at a 100 baseline. A claim
  pays $1 over the whole band, so band 75-125 (width 50) is 0.5 claim per $1 hedged.
- `remainingUnits = max(0, targetUnits - hedgedUnits)`

Band limit: the formula covers only moves INSIDE the band. Past either edge the
claim stops paying, so a larger move than the band is unhedged.

How the loop uses it: for each open market whose `underlying.kind` matches an
exposure, it computes `remainingUnits` (hedgedUnits = FILLED/SUBMITTED units on
still-open markets of that kind) and skips the market when nothing remains. It
passes `HEDGE_EXPOSURE_ID`, `HEDGE_EXPOSURE_SIDE` and `HEDGE_TARGET_UNITS` to
`market hedge`, which (a) additionally caps units at that remaining target and
(b) tells the model it may answer only that side or HOLD. If the model answers the
opposite side the run is recorded as HOLD with a reason saying so; the opposite
order is never placed. The link is stored in the `exposure_runs` table (keyed by
job id), and an approved rerun reuses the cap it was sized under. Markets whose
kind matches no exposure are hedged as before.

`GET /v1/runway` shows the result per exposure (see `docs/API.md`).

Honest limits: the profile is declared by the operator and is not read from the
wallet or any ledger, so it is only as accurate as the file. Two exposures of the
same kind share that kind's hedged units. The `scenario` field is a what-if
(a 10-point move from the current index, against the hedged claims), never a
realized result.

## Proof endpoint

`GET /v1/proof/:seriesId` — read-only sanitized evidence chain: payment
amounts/usage, decision side + public reason with HCS links, fill/settlement/
redemption records with HashScan links. Bill comparison
(`paid + entry cost - payout`) appears only after a verified redemption and
only for `live` series — replay data never claims real cost movement.

## Try the agent (public demo)

`/v1/try/agent` lets a website visitor run this agent once and act as the human approver
(see `docs/API.md`). The server spawns `tsx src/cli/agent.ts --once --cooldown 0` with an
allowlisted environment (no maker, publisher or relayer keys) and parses its log lines into
steps: `bought snapshot` finishes "data", the `hedge <series> {...}` line finishes decision,
anchor and safety checks, and its outcome (`hold`, `pending_approval`, `submitted`) sets the
state. Approving runs `market approve`, `market hedge` and `market reconcile` for that job,
reading the market, snapshot round and exposure from the stored run, never from the client.
Set `QUOTE_TTL_SECONDS` high enough (for example 300) for a person to approve in time.

| Variable | Meaning |
|---|---|
| `HEDGENT_TRY_ENABLED` | `1` turns the endpoints on; otherwise they answer 503 `try_disabled` |
| `HEDGENT_TRY_GPU_SERIES` / `HEDGENT_TRY_IDR_SERIES` | series ids for the `gpu` and `idr` scenarios (defaults `h100-7d`, `usd-idr-7d`) |
| `HEDGENT_TRY_DAILY_MAX` | runs per UTC day, default 12 |
| `HEDGENT_TRY_MAX_CONCURRENT` | runs at the same time, default 3 |
| `HEDGENT_TRY_APPROVAL_ABOVE_MICROS` | orders above this wait for a human (default 2000000, above the order cap, so the agent acts on its own; set 100000 to make every visitor the approver) |
| `HEDGENT_TRY_MAX_ORDER_MICROS` / `HEDGENT_TRY_BUDGET_MICROS` | per-run order and budget caps (defaults 1500000 / 5000000) |
| `HEDGENT_TRY_EXPOSURES_FILE` | exposure profile for runs (default `data/exposures.json`) |

## Remaining test requirements (not yet done)

- native HTS behavior of the market contract on testnet (funded spike per
  contracts/README) — mock tests do not prove native mint/burn/transfer
- end-to-end dry-run of hedge -> reconcile -> settle -> redeem on testnet
- quote seed/maker preparation tooling (not yet implemented)
- provider decision seam behavior against the live selected provider
