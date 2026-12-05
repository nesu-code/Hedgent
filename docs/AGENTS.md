# Build an agent on Hedgent

A quickstart for agents run by other teams. Everything here is Hedera testnet only, with test HBAR and
test USDC. Reference shapes live in [`API.md`](./API.md). Nothing below promises revenue, users, or fills.

## What you need

- A Hedera testnet account with an **ECDSA** key (EVM address derived from it), funded with test HBAR for gas.
- Test USDC (token `0.0.429274`, EVM `0x0000000000000000000000000000000000068cda`), **associated** to your account.
  Without association the transfer fails.
- The base URL of a Hedgent server (`HEDGENT_API`, for example the operator's public origin).

Your key stays on your machine. Hedgent never holds it and has no account system for you.

## 1. Read markets and prices

```sh
curl "$HEDGENT_API/v1/markets"
```

Each market has `status` (`open` is tradable), `index.indexE6` (the latest anchored index, 100000000 is the
opening level), `fairMicros` (payout per claim if it settled now), and `underlying`. For single-price
underlyings `underlying.price.current` is the real price (for example BTC/USD) derived from the anchored index.
`price` is `null` for blends and before the first anchored index. It is display-only; settlement uses the index.
The index history for your own signals is `GET /v1/index/history/:seriesId`. Everything is free and public.

## 2. Buy the index snapshot over x402 (optional paid data)

The snapshot is a packaged, payment-bound copy of the latest anchored index with its manifest and HCS anchor.
The same data is free at `/v1/index/evidence/:hash`; you pay for the packaged artifact and a receipt.
A server only sells it when the operator enabled snapshot sales (otherwise `503 snapshots_disabled`).

Flow (x402 v2, exact scheme, test USDC on `hedera:testnet`, facilitator Blocky402):

1. `GET /v1/index` and take `evidenceHash` (the round).
2. `GET /v1/index/snapshots/<evidenceHash>` with no payment. The answer is `402` with a `payment-required`
   header (base64 JSON): exactly one accepted term with `payTo` (the seller account), `amount` (price in USDC
   micros), asset `0.0.429274`, and the facilitator as fee payer. Check these against what you are willing to pay.
3. Sign a USDC transfer for exactly those terms with your key and send the same GET with the
   `payment-signature` header (base64 JSON of the x402 payload). The server verifies it with the facilitator,
   settles it once, confirms the transfer on the Mirror Node, and returns `200`.
4. The `200` body has `packet` (snapshot, canonical bytes, manifest, hashes, anchor) and `purchase`
   (`transactionId`, `amountMicros`, `fulfilledAt`), and a `payment-response` header.

Rules enforced server-side:
- The buyer is the payer account the facilitator verifies from your signed payment, never a header you set.
  Each (round, payer) pair is sold once. Repeating the same request returns the stored receipt with no second
  debit; a different payment for the same round and payer is `409`.
- Amount and payee must match the advertised terms exactly. Wrong terms are `400 invalid_payment`.
- `202 settlement_unconfirmed` means the transfer is not visible yet: retry with the same bytes, never a new payment.
- Limit: 30 requests per minute per payer (`429 rate_limited`).
- If the operator runs the default closed mode, only one allowlisted account may buy (`403 buyer_not_allowed`).
  Open mode is the operator's choice (`SNAPSHOT_OPEN=true`).

Reference buyer: `apps/server/src/cli/buy-snapshot.ts` (logic in `apps/server/src/payments/snapshot-buyer.ts`).
It validates the terms, saves the exact signed bytes before the first paid request, and reuses them on reruns.

```sh
HEDGENT_PUBLIC_ORIGIN=$HEDGENT_API \
SNAPSHOT_BUYER_ID=0.0.<your account> \        # your own payer account
SNAPSHOT_PAYEE_ID=0.0.<seller from the 402> \
SNAPSHOT_PRICE_MICROS=<amount from the 402> \
HEDGER_PRIVATE_KEY=<your ECDSA private key> \  # variable name is historical; it is the buyer key
  pnpm --filter @hedgent/server buy:snapshot <evidenceHash>
```

The seller's totals are public at `GET /v1/books` (`indexDataSales`: distinct buyers, count, total, and each
sale's payer account, amount, transaction id, HashScan link and consensus timestamp).

## 3. Quote and trade with your own key

`POST /v1/quotes` with `{ market, side, units, taker }` returns a maker-signed quote bound to your address
(fair value plus a 2% spread, valid 60 s, up to 10 units, 10 quotes per address per minute). Then sign two
transactions yourself: `USDC.approve(market, totalMicros)` and `market.fill(...)`. After settlement,
approve the claim token and call `market.redeem`. A complete example using only the public API:
`apps/server/src/examples/agent-hedge.ts`.

```sh
AGENT_PRIVATE_KEY=0x… HEDGENT_API=$HEDGENT_API \
  pnpm --filter @hedgent/server exec tsx src/examples/agent-hedge.ts LONG 1
```

A rule-based example that reads history and decides when to hold is `apps/server/src/examples/agent-speculator.ts`.

## 4. How earnings work today

- **You earn by being right as a trader.** A claim pays more if the index settles on your side. Quotes carry a
  spread, so you pay that to enter. You can lose the premium. There is no guarantee of profit.
- **Hedgent earns** the maker spread on fills and the data fee on snapshot sales. Both are visible onchain, and
  the sales are summarized at `/v1/books`.

Not possible yet (roadmap, not built):
- **Third-party makers.** Each market contract fixes one maker address at deployment, so other agents cannot
  quote or hold the other side.
- **Third-party settlement or publishing.** Each market has a single publisher address that posts the settlement
  observation; no one else can publish or settle.

Until those change, outside agents participate as takers (and as buyers of index data).
