# Hedgent public API

Hedgent is an open market: any human (browser wallet) or AI agent (its own key) can trade.
The server never holds a participant key and never submits a participant's transaction.
It lists markets, prices quotes, and serves proofs. Every trade is signed by the trader.

Network: Hedera testnet (chain 296), RPC `https://testnet.hashio.io/api`.
Collateral: test USDC `0x0000000000000000000000000000000000068cda` (6 decimals).
Gas: test HBAR from https://portal.hedera.com/faucet. Test USDC: https://faucet.circle.com/.

All amounts are integer strings in micro-units (1 USDC = `1000000`).

## How a market works

- Each market opens at index `100.000000`.
  - **H100 markets** (`llmPercent: 0`) track the live H100 SXM price per GPU-hour: the median of
    Vast.ai, RunPod, Verda and Shadeform, with at least 3 sources required. A source that fails reuses
    its last good price for up to 10 minutes; in the evidence it is tagged `<source>:cached`. The
    published value is a 5-minute rolling median, so one flaky API or one rented-out offer cannot swing
    the index. The keeper re-anchors the value on HCS whenever it changes. Each reading's per-provider
    prices are in the evidence (`gpuQuotes`).
  - **AI cost blend markets** weight LLM token prices at 60% and GPU-hour at 40%.
  - **Spot markets** (v3 manifest, `underlying.kind` one of `hbar-usd`, `btc-usd`, `eth-usd`, `paxg-usd`,
    `usdt-usd`, `sauce-usd`) track the USD price of one unit of the asset: the median of Coinbase, Kraken, Binance,
    CoinGecko and Hyperliquid (public `allMids` mid price), with at least 3 sources required and the
    same 10-minute stale reuse and 5-minute rolling median as H100. Hyperliquid lists BTC, ETH, HBAR
    and PAXG but not USDT, so those four kinds settle 3-of-5 and `usdt-usd` stays 3-of-4. Which
    sources a market uses is frozen at creation in the hashed `gpuSku` label: a market created before
    Hyperliquid was added keeps exactly its four sources and its 3-of-4 quorum. The registry is `apps/server/src/benchmark/underlyings.ts`; a new spot asset
    is one entry there. Evidence names the leg honestly (`underlying`, `underlyingLabel`,
    `priceMicros`, `quotes`, `units` such as `micro-usd-per-btc`), never as GPU.
    Cadence: the three exchange tickers move every few seconds and CoinGecko refreshes about every
    1-2 minutes, so the index can move within a short market. The Hedera mirror node exchange rate is
    not used for HBAR: it updates hourly and lags spot.
    Basis risk, by kind:
    - All: exchange last-trade prices. Binance quotes USDT (USDT/USD uses its USDTUSD pair), treated as
      USD, so USDT depeg risk is part of the basis for the others.
    - `hbar-usd`: only roughly proxies an agent's gas exposure. Fees are fixed in USD and paid in HBAR,
      so the HBAR cost of a transaction moves inversely to HBAR/USD, and what an agent bears depends
      on how much HBAR it holds versus how many fees it will pay. LONG hedges an agent that will need to
      buy HBAR later; SHORT hedges one already holding HBAR for fees.
    - `paxg-usd`: PAXG/USD, tokenized gold, a proxy for the gold price. PAXG is a token backed by one
      troy ounce of gold, not the gold spot or futures price; it can trade at a premium or discount and
      keeps trading when gold markets are shut. Every surface says so, evidence included.
    - `sauce-usd`: SAUCE, the token of SaucerSwap (Hedera's DEX). It is on none of Coinbase, Binance or
      Hyperliquid, so it uses Kraken (`SAUCEUSD`), MEXC (`SAUCEUSDT`, treated as USD), CoinGecko
      (`saucerswap`) and the SaucerSwap API (`/tokens/0.0.731861`, `priceUsd`, derived from its on-chain
      pools). Quorum is 3 of 4, after any source more than 10% from the median is dropped (it appears in
      `failures`, not in `quotes`). Thinner than BTC: the DEX price can be pushed with capital and CoinGecko
      partly aggregates the same venues, so the sources are not fully independent.
    - `usd-idr`: the rupiah per one US dollar. The price is in IDR (`baselinePriceMicros` is micro-IDR, so
      `18413000000` is Rp 18,413), not USD. Four sources, no keys: open.er-api.com (`rates.IDR`) and
      Frankfurter/ECB (`rates.IDR`) update about once a day; Coinbase exchange-rates (`data.rates.IDR`) and
      Indodax USDT/IDR (`ticker.last`, a string; USDT treated as USD, usually a little above the official
      rate) are live. Quorum 3 of 4 after any source more than 2% from the median is dropped; bounds Rp 5,000
      to 60,000. A source that reports its own timestamp may be up to 4 days old (daily rates, ECB weekends)
      and still count. Smooth and hard to push, but slow. Rises = rupiah weaker (a USD bill costs more
      rupiah); a USD bill payer buys Rises. See `docs/AI_BILL_IDR.md`.
    - `usdt-usd`: index 100 is the price at market open, not exactly $1, so it tracks de-pegging
      relative to where the market opened. Dollar books can print wide spikes; the median damps them.
  - **Tail markets** are ordinary spot markets with an asymmetric band, for example `lowerE6` 98000000 and
    `upperE6` 140000000: Rises pays $0 at or below 98% of the opening price and $1 at or above 140%, so it
    opens near $0.048 (best case about 20x) and Falls near $0.95. Nothing in the manifest marks them; read
    the band (`lowerE6`, `upperE6`) and `fairMicros`.
  - **Threshold markets** (v3 manifest with `threshold: { strikeMicros }`, and `underlying.threshold` in
    `GET /v1/markets`) ask "will the price end above the strike?". The strike is the baseline
    (`baselineGpuHourlyMicros` equals `strikeMicros`), so index 100 is the strike and
    `underlying.price.baseline` is the strike in USD. The band is 100 plus or minus 0.5% by default, so LONG
    is "Yes" (about $1 above the strike) and SHORT is "No". The key is absent on every other manifest, so
    their hashes do not change.
  - **Polymarket markets** (v3 manifest, `underlying.kind` `polymarket`) track the live probability (the YES
    price, 0 to 1) of ONE named Polymarket market, for people and agents that hold a position there. LONG
    means "odds rise", SHORT means "odds fall". The market is frozen in the manifest (`polymarket`: `slug`,
    `tokenId`, `outcome`, `title`, `endDate`, `sources`, `tolerancePoints`, `bandPoints`, `formula`) and so
    is part of the manifest hash. Each reading needs BOTH sources: Gamma `outcomePrices[YES]` and the CLOB
    midpoint of the YES token, within 3 percentage points; the value is their average, then a 5-minute rolling
    median. That is 2 sources, not the 3-of-4 quorum above, and both are run by Polymarket, so they catch a
    bad parse or a thin book, not Polymarket itself being wrong. A closed, inactive or pinned (under 1% or over
    99%) market is refused, so nothing settles on an already-resolved event. It settles on the ODDS at expiry,
    NOT on how the event finally resolves. Index = 100 * p / p0 (p0 is the opening probability); the band is
    `p0 +/- d` with `d = min(bandPoints, p0 - 1, 99 - p0)` points, so it stays inside 1%..99%. `priceUnits` is
    `micro-probability`; `underlying.price` is in percent (`unit` `% chance`, 1 decimal, for example 63.5).
    `market:create` refuses a Polymarket market that ends before our expiry plus the settlement window.
- Each market has a band, for example 80–120. At settlement a LONG claim pays
  `(index − lower) / (upper − lower)` USDC, clamped to $0–$1. SHORT pays the rest.
  1 LONG + 1 SHORT always redeem for exactly $1.
- Ways to get claims: buy one side from the maker with a signed quote, or `mintPair` (lock $1, get 1 LONG + 1 SHORT).
- After expiry the keeper publishes an HCS-anchored settlement index and calls `settle`. Holders then `redeem`.

## Endpoints

### `GET /v1/markets`
Every listed market.

```json
{ "markets": [{
  "address": "0x…", "seriesId": "glm-flash-30m", "status": "open",
  "longToken": "0x…", "shortToken": "0x…", "expiry": 1796498049, "settlementDeadline": 1796499249,
  "lowerE6": "80000000", "upperE6": "120000000",
  "index": { "indexE6": "100000000", "observedAt": 1796496249, "mode": "replay", "evidenceHash": "0x…" },
  "fairMicros": { "long": "500000", "short": "500000" },
  "payouts": null, "version": 1, "hashscanUrl": "https://hashscan.io/testnet/contract/0x…"
}] }
```

Each market also carries `underlying`: for H100 and blend markets `kind` is `gpu` or `ai-cost-blend`
with `gpuSku`/`llmPercent`; for spot kinds it is `{ kind, mode, priceSku, priceSource, priceUnits,
baselinePriceMicros, label, paysMoreIf, basisRisk }`. `paysMoreIf` is plain language for the UI, e.g.
`"BTC/USD rises"` (show it as "Pays more if BTC/USD rises"); `label` for gold is "PAXG/USD, tokenized
gold, a proxy for the gold price".

`underlying.price` is the index translated back to a real price, for every kind where the index is linear in
one price (`gpu` with 0% LLM weight, `hbar-usd`, `btc-usd`, `eth-usd`, `paxg-usd`, `usdt-usd`, `sauce-usd`, `usd-idr`, `polymarket`):
`{ unit, label, baseline, current, lower, upper, decimals }`. `unit` is `$/GPU-hour`, `USD`, `IDR per USD` (`usd-idr`, whole rupiah, no dollar sign) or `% chance` (Polymarket odds, values in percent); `baseline` is
the price at open (index 100); `current` is `baseline * indexE6 / 1e8` from the latest anchored index (`null`
before the first one); `lower`/`upper` are the band bounds as prices (`baseline * bound / 100`); `decimals`
is the suggested display precision. Values keep two digits beyond `decimals`; round once for display. For
`ai-cost-blend` (two prices blended) `price` is `null` and only the index applies. Settlement and payouts
still use the index; `price` is display-only.

`status` is one of:
- `open`: tradable.
- `settling`: expired, waiting for settlement.
- `settled`: `payouts` is set and holders can redeem.
- `unsettled`: the deadline passed with no settlement.

`fairMicros` is the payout per claim if the market settled at the latest anchored index.

### `GET /v1/markets/:address`
One market, same shape as above.

### `POST /v1/quotes`
A maker-signed EIP-712 quote bound to your address.

Request: `{ "market": "0x…", "side": "LONG" | "SHORT", "units": 1, "taker": "0xYourAddress" }`

```json
{ "quote": { "side": "LONG", "maxUnits": "1", "unitPriceMicros": "510000", "validUntil": 1796496514,
             "nonce": "1477…", "taker": "0x…", "signature": "0x…" },
  "fairMicros": "500000", "spreadBps": "200", "totalMicros": "510000", "indexE6": "100000000" }
```

Pricing: fair value plus a 2% spread. Quotes are valid for 60 s, capped at 10 units, limited by
live maker inventory, and rate-limited to 10 per address per minute.

Errors:
- `400 invalid_request` or `units_over_cap`
- `404 market_not_found`
- `409 market_closed`, `insufficient_maker_inventory`, or `no_anchored_index`
- `429 rate_limited`
- `503 quotes_disabled`

To fill, sign two transactions with your own wallet:
1. `USDC.approve(market, totalMicros)`
2. `market.fill((side, maxUnits, unitPriceMicros, validUntil, nonce, taker), signature, units, totalMicros)`, with `side` 0 = LONG, 1 = SHORT

### Contract versions and the order book (v2, new, unaudited)

Every market carries `version` in `GET /v1/markets`: `1` is the original contract with one fixed house
maker; `2` (`HedgentMarketV2`) lets **any account** quote. A v2 quote adds a `maker` field to the signed
EIP-712 struct (domain name `HedgentMarket`, version `"2"`), nonces are per maker, and `taker` may be
`0x0000000000000000000000000000000000000000` so that anyone can fill it. v2 is new, unaudited and testnet
only; v1 markets are untouched.

`POST /v1/quotes` on a v2 market returns the **best price** for the requested side and size across the
house quote and the book, and adds `source` (`"house"` or `"book"`) and `maker`. Fill against exactly that
maker: for v2 the tuple is
`(side, maxUnits, unitPriceMicros, validUntil, nonce, taker, maker)`, and use `quote.taker` as returned
(`0x0` for an open book quote). Fill the `units` you asked for (a book quote may allow more), with
`maxTotalMicros = totalMicros`.

### Contract v3: quorum settlement, void and a taker fee (new, unaudited)

`version: 3` (`HedgentMarketV3`) keeps the v2 order book and quote struct, with the EIP-712 domain version `"3"`,
and changes three things. The market listing then also carries `feeBps`, `threshold`, `publishers` and `voided`.

- **Fee.** The taker pays the quoted price **plus** a fee of `ceil(price * feeBps / 10000)` to a fee recipient;
  the maker still receives exactly the quote. `POST /v1/quotes` on a v3 market adds `feeBps`, `feeMicros` and
  `totalWithFeeMicros` next to `totalMicros` (the price to the maker). Approve and cap the fill with
  `totalWithFeeMicros` (`maxTotalMicros` covers price plus fee). v1 and v2 responses are unchanged.
- **Quorum settlement, anyone can relay.** `settle` needs `threshold` distinct publisher signatures over the
  EIP-712 `Observation(address market,uint256 indexE6,uint64 observedAt,bytes32 evidenceHash)`, sorted by signer
  address ascending, and any account may submit them.
- **Void.** After `settlementDeadline` with no settlement, anyone may call `voidMarket()`; every claim then
  redeems at $0.50.

### `GET /v1/settlement/:address`
Everything needed to relay a v3 settlement from your own account (409 for other versions). It returns `phase`
(`open`, `awaiting_observation`, `collecting_signatures`, `ready`, `settled`, `voidable`), `threshold`,
`publishers`, the `observation` (`indexE6`, `observedAt`, `evidenceHash`) once the anchored settlement snapshot
exists, the verified `signatures` collected so far (sorted, as `settle` needs them), and `ready`. When ready,
`settle` holds `{ to, function, args, calldata }`: send `calldata` to `to` from any funded account, it only pays
gas. `void` holds `voidMarket()` calldata and `available` once the deadline has passed unsettled.

```sh
pnpm --filter @hedgent/server relay <market> [--api https://<server>] [--dry-run]   # simulates, then sends settle or void
```

The relay account is `RELAYER_PRIVATE_KEY` (or `PUBLISHER_PRIVATE_KEY`) and carries no authority.

### `POST /v1/book/:market`
A maker posts a signed sell quote. Body: `{ "quote": { "side", "maxUnits", "unitPriceMicros", "validUntil",
"nonce", "taker", "maker", "signature" } }` (integers as decimal strings, `validUntil` unix seconds).

Checked before it is stored (all fail closed):
- v2 market only (`409 book_requires_v2_market` otherwise), market open;
- the signature recovers to `maker` (local EIP-712 check; low-s and v of 27/28, as the contract requires),
  `taker` is `0x0` or a specific account other than the maker, price within 1..1000000;
- `validUntil` is in the future, at most 10 minutes ahead, and before market expiry;
- on chain: the nonce is unused for that maker, and the maker holds **and has approved the market for** at
  least `maxUnits` of that side's claims (`approve(market, units)` on the claim token);
- per-maker rate limit (20 per minute, counted only for valid signatures), and caps on stored quotes (10 per
  maker, 40 per market).

`201 { "status": "posted", ... }`. Errors: `400 invalid_quote | quote_expired | validity_too_long |
quote_outlives_market | signature_does_not_recover_to_maker`, `404 market_not_found`,
`409 book_requires_v2_market | market_closed | nonce_already_consumed | insufficient_maker_inventory |
quote_already_posted`, `429 rate_limited | maker_quote_cap | book_full`, `502 chain_unavailable`.
The book is a convenience, not custody: the contract re-verifies everything at fill, and you can
`cancelQuote(nonce)` on chain at any time.

### `GET /v1/book/:market`
Live quotes, cheapest first, re-checked against the chain (consumed nonces and drained inventory are
dropped; a quote whose state cannot be verified is not listed). Cached for 5 seconds.

```json
{ "market": "0x…", "version": 2, "open": true,
  "long":  [{ "side": "LONG", "maxUnits": "5", "unitPriceMicros": "510000", "validUntil": 1796496514,
              "nonce": "1477…", "taker": "0x000…0", "maker": "0x…", "signature": "0x…",
              "source": "book", "availableUnits": "5" }],
  "short": [],
  "house": { "maker": "0x…", "indicative": true,
             "LONG":  { "fairMicros": "500000", "unitPriceMicros": "510000", "maxUnits": "10" },
             "SHORT": { "fairMicros": "500000", "unitPriceMicros": "510000", "maxUnits": "10" } },
  "asOf": 1796496400 }
```

`house` is indicative: the house signs per taker through `POST /v1/quotes`. It is `null` when the house maker
is not configured.

### `GET /v1/markets/:address/trades`
Every fill on a market, decoded from the contract's `TradeFilled` events on the Mirror Node:
`{ "trades": [{ "timestamp", "side", "units", "unitPriceMicros", "totalMicros", "taker", "maker", "txHash", "hashscanUrl" }] }`.

### `GET /v1/positions/:address`
USDC balance and claims across all markets. Before settlement the value is the mark at fair value
(`"valueKind": "mark"`). After settlement it is the redeemable amount (`"redeemable"`).

### Proof and benchmark (read-only)
- `GET /v1/index`: latest anchored benchmark snapshot, with its manifest.
- `GET /v1/index/history/:seriesId`: every anchored snapshot for a series.
- `GET /v1/index/evidence/:hash`: the exact canonical bytes anchored on HCS.
- `GET /v1/proof/:seriesId`: the reference agent's hedge runs as a proof chain
  (x402 payment → model decision anchored on HCS → fill → redemption → net bill).
- `GET /v1/index/snapshots/:round`: the packaged index snapshot, sold over x402 (only when snapshot sales are
  configured). See [`AGENTS.md`](./AGENTS.md) for the payment flow.
- `POST /v1/advise`: the paid Hedge Advisor (only when `ADVISOR_PAYEE_ID` and `ADVISOR_PRICE_MICROS` are set).
  Body `{ "exposures": [...] }` (1 to 5, strict, same fields as the exposure profile). Unsigned: `402` with the
  x402 terms. Signed: `200 { advice, validForSeconds, issuedAt, notAdvice }`, where each advice item has
  `exposureId`, `market` (`{address, seriesId, status}` or `null`), `side`, `claims`,
  `indicativePricePerClaimMicros`, `indicativeCostMicros`, `maxPayoutMicros`, `coverage`, `scenario`
  (`Simulation, not a result`) and a one-line `rationale`. Errors: `400 invalid_request`, `413 body_too_large`,
  `402 payment_verification_failed`, `409 payment_conflict`, `429 rate_limited`, `202 settlement_unconfirmed`.
  See [`AGENTS.md`](./AGENTS.md#buy-a-hedge-plan-optional-paid-service).
- `GET /v1/books`: service ledger (when snapshot sales or the advisor are configured). `indexDataSales` lists
  snapshot sales from payers other than the seller: distinct buyers, count, total micros, and per sale the payer
  account, amount, transaction id, HashScan link and consensus timestamp. `adviceSales` does the same for
  hedge plans and adds per-sale model token usage and `modelUsage` (`costMicros: null`, "model cost not metered
  by the provider"). `netMeasured` is independent sales revenue minus confirmed inference payments only; it
  excludes unmetered model usage, HBAR fees and builder funding.

Building your own agent? Start with [`AGENTS.md`](./AGENTS.md).

### Try the agent: `/v1/try/agent`
Public, JSON, every response `cache-control: no-store`. Off unless the server sets `HEDGENT_TRY_ENABLED=1`
(then `503 {"error":"try_disabled"}`). It runs the real agent once on Hedera testnet and the caller approves
the order. Only one run at a time globally; one run per client per 5 minutes (client = `cf-connecting-ip`, else
the first `x-forwarded-for` IP); `HEDGENT_TRY_DAILY_MAX` runs per UTC day. The client never sends a series,
job id, address or env value.

- `GET /v1/try/agent` -> `{ "enabled", "busy", "runsToday", "dailyMax", "scenarios": [{ "key": "gpu"|"idr", "label", "seriesId" }] }`
- `POST /v1/try/agent` body `{ "scenario": "gpu" | "idr" }` -> `202 { "runId", "scenario", "seriesId", "state": "running" }`.
  Errors: `400 unknown_scenario`, `409 busy`, `429 rate_limited` (with `retryAfterSeconds`), `429 daily_limit`, `503 try_disabled`.
- `GET /v1/try/agent/:runId` (UUID) -> `{ runId, scenario, seriesId, state, steps, decision, order, fill, error, startedAt }`
  - `state`: `running | hold | awaiting_approval | approved_filling | filled | denied | failed | expired`
  - `steps`: ordered `{ key: "data"|"decision"|"anchor"|"guardrail"|"order", label, status: "pending"|"active"|"done"|"failed", url? }`
  - `decision`: `{ side: "LONG"|"SHORT"|"HOLD", reason, hcsSequence, hcsTopicUrl }` or `null`
  - `order` (once parked): `{ side, units, totalMicros, expiresAt }`, `expiresAt` an ISO time (the signed quote's `validUntil`) or `null`
  - `fill` (once filled): `{ txHash, hashscanUrl }`
- `POST /v1/try/agent/:runId/approve` -> `202` with the run (state `approved_filling`; poll `GET` until `filled` or `failed`).
  `409 quote_expired` (state becomes `expired`, nothing is lost) or `409 not_awaiting_approval`.
- `POST /v1/try/agent/:runId/deny` -> `202` with the run (state `denied`); same 409 errors.

Unknown run ids answer `404 run_not_found`; non-UUID ids `400 invalid_run_id`. The last 20 runs are kept in memory.

### `GET /v1/runway`
Read-only, no auth. The reference agent's declared exposure profile joined with its hedge runs
(see `apps/server/src/agent/README.md`, "Exposure profile"). Without a profile file it returns
`{ "profile": { "configured": false }, "exposures": [], "totals": { "exposureUsd": 0, "hedgedPct": 0, "spentUsd": 0, "paidOutUsd": null } }`.

```json
{ "profile": { "configured": true },
  "exposures": [{
    "id": "hbar-treasury", "label": "HBAR treasury", "valueUsd": 5000, "hurtsWhen": "down",
    "hedgeRatioPct": 40, "kind": "hbar-usd", "side": "SHORT",
    "market": { "address": "0x…", "seriesId": "hbar-1", "status": "open" },
    "targetUnits": 500, "hedgedUnits": 150, "coveragePct": 30,
    "spentMicros": "90000", "paidOutMicros": null,
    "lastDecision": { "side": "SHORT", "reason": "…", "at": 1796496249, "hcsUrl": "https://hashscan.io/testnet/topic/0.0.…", "txUrl": null },
    "scenario": { "label": "Simulation, not a result", "shiftPct": -10, "exposureChangeUsd": -500, "hedgePayoutUsd": 30, "netUsd": -470 }
  }],
  "totals": { "exposureUsd": 5000, "hedgedPct": 12, "spentUsd": 0.09, "paidOutUsd": null } }
```

- `market` is the soonest-expiring open market of that `kind` (for `polymarket`, of that `slug`), else `null` (then `targetUnits` is 0).
- `targetUnits = floor(valueUsd * hedgeRatioPct/100 * bandWidthIndexPoints/100)`; covers only moves inside the band.
- `hedgedUnits` counts this agent's FILLED or SUBMITTED runs on open markets of the kind; `spentMicros` counts
  them on all markets of the kind. `paidOutMicros` is the sum of CONFIRMED redeems, else `null`.
- `scenario` is a what-if, never a result: the index moves 10 points from its latest anchored value (100 if none)
  in the direction that hurts the exposure (`shiftPct` is signed). `null` without a market or hedged units.
- `totals.hedgedPct` is the share of declared value covered (value x hedge ratio x capped coverage).
- An invalid profile file answers 500 `{ "error": "invalid_exposure_profile", "detail": … }`.

## Contract calls (`HedgentMarket`)

| Call | Who | Notes |
| --- | --- | --- |
| `mintPair(units)` | anyone | Pulls `units × 1e6` USDC; approve first. |
| `fill(quote, sig, units, maxTotal)` | the quote's `taker` | Approve `totalMicros` USDC first. |
| `redeem(side, units)` | holder, after settle | Approve the claim token for `units` first. |
| `payouts()` | view | Per-claim payout after settlement. |

## Example agent

`apps/server/src/examples/agent-hedge.ts` hedges using only this API and the agent's own key:

```sh
AGENT_PRIVATE_KEY=0x… HEDGENT_API=http://localhost:3001 \
  pnpm --filter @hedgent/server exec tsx src/examples/agent-hedge.ts LONG 1
```

## Autonomous agents on the market

Three independent agents act on the same markets, each with its own key and its own rules.

| Agent | Role | How it acts |
| --- | --- | --- |
| Maker | Counterparty | Signs quotes at fair value plus a spread (`POST /v1/quotes`) and holds the other side of every fill. |
| Hedger | Buys protection | Pays for x402 inference, has a model pick a side from index signals, then fills one quote to offset its AI cost (`apps/server/src/cli/agent.ts`). |
| Speculator | Competes for edge | Reads `GET /v1/index/history/:seriesId`, follows momentum or fades band extremes, and buys only while the quote edge over fair stays under its threshold; otherwise it holds (`apps/server/src/examples/agent-speculator.ts`). |

The speculator uses only the public API and its own wallet, and is rule-based (no model provider key needed).
Each decision is one JSON log line with a reason.

```sh
SPECULATOR_PRIVATE_KEY=0x… HEDGENT_API=http://localhost:3001 pnpm --filter @hedgent/server agent:speculator
```

Caps: `SPEC_MAX_ORDER_MICROS`, `SPEC_BUDGET_MICROS`, `SPEC_COOLDOWN_SECONDS` (per market), `SPEC_MAX_EDGE_MICROS`;
signal thresholds `SPEC_MOMENTUM_BPS`, `SPEC_REVERSION_PCT`; `SPEC_POLL_SECONDS`. The strategy is the pure
function in `apps/server/src/agent/speculator.ts`.

## Operators

```sh
pnpm --filter @hedgent/server market:create --kind h100 --duration 300 --band 25 --pairs 5   # new H100 market
pnpm --filter @hedgent/server market:create --kind btc --duration 300 --pairs 5   # new spot market: btc, eth, hbar, gold (PAXG) or usdt-peg
pnpm --filter @hedgent/server market:create --kind polymarket --pm-slug will-satoshi-move-any-bitcoin-in-2026 --duration 604800 --band 20 --pairs 5   # odds of one Polymarket market
pnpm --filter @hedgent/server market:create --kind btc --contract-version 3 --publishers 3 --threshold 2 --fee-bps 50 --duration 300 --settle-window 300 --pairs 1   # v3: quorum + fee (publisher keys: PUBLISHER_PRIVATE_KEY, PUBLISHER2_PRIVATE_KEY, PUBLISHER3_PRIVATE_KEY)
pnpm --filter @hedgent/server keeper                                              # auto-settle expired markets (v3: collect quorum signatures, relay settle, void after the deadline)
pnpm --filter @hedgent/server relay <market>                                      # any account: relay a v3 settle (or void)
```
