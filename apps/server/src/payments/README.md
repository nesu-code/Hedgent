# Payments (server-internal)

Scope: strict read-only settlement confirmation plus the private x402-paid
inference route. Nothing here performs deployments or broadcasts outside the
x402 facilitator flow, and no public unsigned endpoint exists.

## Files

- `hedera-settlement.ts` — read-only Mirror Node confirmation of one exact
  USDC transfer. Confirms *payment only*: not fulfillment, not x402 origin,
  not uniqueness against a job. Callers must bind it to a trusted expected
  quote/job and deduplicate before use.
- `x402.ts` — v2 wire helpers: exact terms, challenge/response headers,
  strict payload parsing (server-validated terms are reconstructed, never
  caller-forwarded), facilitator verify/settle, and `signChallenge` for the
  buyer side. The payload's resource URL is wire metadata, **not** a
  signature binding — access control is the bearer token plus the configured
  payer account.
- `inference.ts` — `POST /v1/inference/:jobId` state machine
  (SETTLING → CONFIRMED → RUNNING → FULFILLED). Replay of a known payment
  reads local state first and never depends on the facilitator.

## Configuration

Route activates only when an `INFERENCE_*` key (`INFERENCE_ROUTE_TOKEN`,
`INFERENCE_PRICE_MICROS`, `INFERENCE_PAYEE_ID`, `INFERENCE_PAYER_ID`,
`INFERENCE_MODEL`) is set; once activated, the remaining variables are
required, including `HEDGENT_PUBLIC_ORIGIN` and the selected provider key
(server-only; the `pay:inference` CLI never sees it). `HEDGENT_DB_PATH` overrides the SQLite path.

## Paying for a job (private CLI)

```sh
uuidgen | tr 'A-Z' 'a-z'   # generate and lowercase a job id once
pnpm --filter @hedgent/server pay:inference <lowercase-uuid>
```

Required env: `HEDGENT_PUBLIC_ORIGIN`, `INFERENCE_ROUTE_TOKEN`,
`INFERENCE_PAYER_ID`, `INFERENCE_PAYEE_ID`, `INFERENCE_PRICE_MICROS`,
`HEDGER_PRIVATE_KEY`; optional `HEDGENT_SIGNATURE_DIR`.

Retry semantics:

- Before the first signed POST, the exact payment signature is written to
  `<signature-dir>/<jobId>.payment-signature` with mode `0o600` (directory
  `0o700`, default: `signatures/` next to the state DB).
- Every rerun reuses those exact bytes. If the stored signature no longer
  matches the current terms (price, payee, asset), the CLI aborts — it will
  never regenerate a different payment for the same job.
- A `202`, timeout, or any non-200 means stop and reconcile: rerun the same
  command with the same job id. A confirmed-but-stuck job stays RUNNING and
  requires operator reconciliation — it must not be reused for hedge sizing.
- Paid signature artifacts are never deleted automatically; remove them only
  as a deliberate operator action.

## Economics

The x402 per-job price is what the buyer pays this service — it is not the
upstream provider's separate fee. Spend is booked only when the payment is
confirmed on chain; provider failures never mint usage or refunds.

The provider is selected by `LLM_PROVIDER` (`openai` default, `heurist`, or
`tokenrouter`) and billed only with its own key (`OPENAI_API_KEY` /
`HEURIST_API_TOKEN` / `TOKENROUTER_API_KEY`). Paid fulfillment requires real nonzero completion-token
usage in the provider response; a response without verifiable usage fails the
job rather than fabricating metering. No live paid API call has been made
from this repo — the first real provider check is a separate operator step
from the paid x402 workflow.

## Snapshot buyer pilot

`GET /v1/index/snapshots/:round` sells a payment-bound packaged artifact of an
anchored benchmark snapshot to a single allowlisted buyer account
(`SNAPSHOT_BUYER_ID`). The paid product is a packaged artifact / paid service:
the underlying benchmark data remains independently public and verifiable at
`/v1/index/evidence/:hash`. A completed sale is not, by itself, proof of a
profitable agent — verify outside-party provenance manually before claiming
external revenue.

Open mode: `SNAPSHOT_OPEN=true` (with `SNAPSHOT_PAYEE_ID`, `SNAPSHOT_PRICE_MICROS`,
`HEDGENT_PUBLIC_ORIGIN`; `SNAPSHOT_BUYER_ID` must be unset) lets any payer buy. The
buyer is the facilitator-verified payer account, so each `(round, payer)` is sold
once, replays return the stored receipt, and every request (replays included) is
verified first so a forged payload cannot read another payer's receipt. Limit:
30 requests per minute per verified payer (429). Default stays the closed
single-buyer allowlist. `/v1/books` adds an `indexDataSales` section (distinct
non-seller buyers, count, total micros, per-sale on-chain facts).

Buyer side: `pnpm --filter @hedgent/server buy:snapshot <evidenceHash>`
(`src/cli/buy-snapshot.ts`, logic in `snapshot-buyer.ts`) is the sibling of
`pay:inference`. It validates the advertised terms via `signChallenge`, persists
the exact signed bytes (0o600, `signatures/snapshot-<hash>.payment-signature`)
before the first signed GET, and reuses them on every rerun; a changed-terms
mismatch, 202 or timeout means stop, and a different payment is never generated
automatically. It prints one JSON line: `transactionId`, `amountMicros`,
`evidenceHash`, `indexE6`. Env: `HEDGENT_PUBLIC_ORIGIN`, `SNAPSHOT_BUYER_ID`,
`SNAPSHOT_PAYEE_ID`, `SNAPSHOT_PRICE_MICROS`, `HEDGER_PRIVATE_KEY`.

The hedger agent uses it to pay for its own data: each cycle it buys the latest
anchored snapshot, then pins `market hedge` to that round. With
`SNAPSHOT_BUYER_ID` set to the hedger account, `/v1/proof/:seriesId` shows the
FULFILLED purchase as `dataPurchase` on each hedge run. Unit tests cover this
with mocks only; a live testnet purchase has not been run yet.

`GET /v1/books` is the seller ledger: FULFILLED snapshot revenue payable to
the configured seller, plus CONFIRMED-or-later inference costs debited by the
same account (consensus timestamp required). It is labeled
`period: 'all-recorded'`, `scope: 'confirmed-testnet-usdc-only'`,
`qualification: 'not-assessed'` — no HBAR estimates, no builder funding, no
profit claim.
