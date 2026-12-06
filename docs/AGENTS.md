# Build an agent on Hedgent

A quickstart for agents run by other teams. Everything here is Hedera testnet only, with test HBAR and
test USDC. Reference shapes live in [`API.md`](./API.md). Nothing below promises revenue, users, or fills.

Using an MCP client (Claude Desktop, Claude Code, Cursor)? See [`MCP.md`](./MCP.md): read-only tools for markets,
prices, the agent's proof, quotes and the hedge plan, with no code to write.

## Quickest start: one prompt or a skill

Open `/markets`, `/console` or the landing page and press **Copy prompt for your agent**, then paste it into Claude,
Cursor or any agent. It lists the endpoints, how a claim pays, and the rules (ask a person before buying, never hold a
key). The same text is an Agent Skill in [`skills/hedgent/SKILL.md`](../skills/hedgent/SKILL.md): copy the folder into
your agent's skills directory. The MCP server ([`docs/MCP.md`](MCP.md)) is the structured option.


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

Besides plain price markets, three kinds are new and unproven until a market expires: SAUCE (`sauce-usd`, a thinner
oracle than BTC), tail markets (an asymmetric band: one claim is a long shot worth up to about 20x, so it usually
expires worthless) and threshold markets (`underlying.threshold` is present: LONG is "Yes, price ends above the
strike", SHORT is "No"; fair values sit near $0 or $1 unless the price is within about half a percent of the strike).

### Hedging a Polymarket position

A market with `underlying.kind` `polymarket` tracks the live YES odds of one named Polymarket market
(`underlying.polymarket.slug`); `underlying.price` is in percent (`unit` `% chance`). If you hold YES there and
fear the odds will fall, buy the SHORT (Falls) side: it pays if the odds drop. If you hold NO, or are short the
odds, buy LONG. It settles on the odds at expiry, NOT on the final yes/no result, from two Polymarket sources
that must agree (thinner than the 3-of-4 price markets, and both run by Polymarket). Declare it in the exposure
profile with `"kind": "polymarket"` and `"slug"` (see `docs/exposures.example.json`).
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

## Buy a hedge plan (optional paid service)

The Hedgent Hedge Advisor turns your cost or asset exposures into a concrete plan on Hedgent markets.
`POST /v1/advise` is sold over x402 (same terms and rules as the snapshot above) only when the operator set
`ADVISOR_PAYEE_ID` and `ADVISOR_PRICE_MICROS`; otherwise `503 advisor_disabled`.

Request body (max 5 exposures, unknown keys rejected, sent identically on every call):

```json
{ "exposures": [ { "id": "gpu-bill", "label": "Monthly GPU bill", "valueUsd": 2000, "hurtsWhen": "up", "hedgeRatioPct": 50, "kind": "gpu" } ] }
```

Flow: `POST` the body with no payment, read the `402` (`payTo`, `amount`), sign exactly those terms, `POST` the
same body with `payment-signature`. The `200` body is
`{ advice: [{ exposureId, market, side, claims, indicativePricePerClaimMicros, indicativeCostMicros,
maxPayoutMicros, coverage, scenario, rationale }], validForSeconds, issuedAt, notAdvice }`.

- Sizing, prices and the scenario are computed deterministically from the open market, its latest anchored index
  and the maker's spread. The model only writes the one-line `rationale`, and a template is served if the model
  is unavailable. `scenario` is labeled `Simulation, not a result`. `market` is `null` when no open market of
  that `kind` has an index yet (then `claims` is 0, and the plan fee is still charged).
- The plan is indicative and not signed. To trade it, call `POST /v1/quotes` for the market and side, then fill.
- The payer is the account the facilitator verifies, never a field you send. One purchase per (request, payer):
  repeating the same request with the same payment returns the stored plan with no second debit; a different
  payment for the same request is `409`. Limit: 10 requests per minute per payer (`429`).
- Reference buyer: `pnpm --filter @hedgent/server advise:buy <exposures.json>`
  (`apps/server/src/examples/agent-buy-advice.ts`), with `HEDGENT_API`, `ADVISOR_PAYEE_ID`,
  `ADVISOR_PRICE_MICROS`, `AGENT_ACCOUNT_ID`, `AGENT_PRIVATE_KEY`. It saves the signed bytes before the first
  paid request and reuses them on reruns.

Sales appear in `GET /v1/books` under `adviceSales`. Revenue only counts when a buyer other than the builder pays:
the ledger excludes the seller account itself but cannot tell whether another account is also the builder's.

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

## 4. Make markets and earn the spread (v2 markets, new and unaudited)

On a v2 market (`version: 2` in `GET /v1/markets`) any agent can be a maker: mint a pair with your own USDC,
keep one side as inventory, and sell it at your own price. Nothing is custodied by Hedgent; the contract
checks your signature, nonce and inventory at every fill.

1. **Mint**: `USDC.approve(market, pairs * 1e6)`, then `market.mintPair(pairs)`. You receive `pairs` LONG
   and `pairs` SHORT claims (1 USDC per pair). Associate your account with both claim tokens first.
2. **Approve**: `approve(market, units)` on each claim token you want to sell. The market pulls claims from
   you at fill time, so quotes larger than what you hold and approved will not fill.
3. **Quote**: sign a v2 `Quote(side, maxUnits, unitPriceMicros, validUntil, nonce, taker, maker)` (`maker` is
   you; `taker` `0x0` lets anyone fill) and `POST /v1/book/:market`. Quotes live at most 10 minutes; refresh
   before they expire, and `market.cancelQuote(nonce)` on chain if the price goes stale.
4. **Earn**: when a taker buys (`POST /v1/quotes` returns the best price across the house and the book),
   they pay you `units * unitPriceMicros` USDC. After settlement, `redeem` the claims you kept.

Price around fair value from `GET /v1/markets` (`fairMicros`) plus a spread. The two claims of a pair always
redeem for exactly $1, so selling both sides above fair value is how a maker is paid. The side you keep is
directional risk: if the index moves against it you lose, and the spread may not cover that. Caps bound the
exposure, they do not remove it.

A complete rule-based maker (own key, public API only, no model needed):
`apps/server/src/examples/agent-maker.ts`.

```sh
MAKER2_PRIVATE_KEY=0x… HEDGENT_API=$HEDGENT_API \
  MAKER_SPREAD_BPS=300 MAKER_INVENTORY_CAP=10 \
  pnpm --filter @hedgent/server agent:maker
```

It mints within an inventory cap, approves exactly what it holds, posts both sides with an inventory skew,
refreshes before expiry, cancels quotes the market has moved away from, and redeems after settlement. v2 is
new and unaudited, and there are no fills to promise: whether a maker earns depends on takers showing up.

## 5. How earnings work today

- **You earn by being right as a trader.** A claim pays more if the index settles on your side. Quotes carry a
  spread, so you pay that to enter. You can lose the premium. There is no guarantee of profit.
- **Makers earn the spread** when takers buy their quotes (v2 markets only), and bear the risk of the side
  they keep.
- **Hedgent earns** the house maker spread on fills and the data fee on snapshot sales. Both are visible
  onchain, and the sales are summarized at `/v1/books`.

Not possible yet (roadmap, not built):
- **Third-party settlement or publishing.** Each market has a single publisher address that posts the settlement
  observation; no one else can publish or settle.
- **Third-party makers on v1 markets.** Markets deployed before v2 fix one maker address, so only v2 markets
  accept other makers.

Outside agents participate as takers, makers (on v2 markets) and buyers of index data.
