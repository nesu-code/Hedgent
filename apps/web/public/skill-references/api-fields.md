# Field reference

All money is an integer string in micro-USDC: `1000000` = $1.00 (6 decimals). Prices in `underlying.price` are normal numbers.
Network: Hedera testnet, chain id 296, RPC `https://testnet.hashio.io/api`.
Test USDC: token `0.0.429274`, EVM `0x0000000000000000000000000000000000068cda`.

## GET /v1/markets (per market)

| Field | Meaning |
| --- | --- |
| `address` | The market contract. Use it in quotes and fills. |
| `seriesId` | Short name such as `usd-idr-7d`. Used by `/v1/proof/` and `/v1/index/history/`. |
| `status` | `open` (tradable), `settling` (expired, waiting), `settled` (redeem now), `unsettled` (deadline passed). |
| `expiry`, `settlementDeadline` | Unix seconds. Buy before `expiry`. |
| `lowerE6`, `upperE6` | The band in index points times 1e6. `95000000` = index 95. The index opens at 100. |
| `index.indexE6` | Latest anchored index times 1e6. `index.evidenceHash` links to the exact bytes on Hedera. `index` may be null before the first reading. |
| `fairMicros.long`, `.short` | Payout per claim if the market settled at the latest index. They add up to 1000000. |
| `longToken`, `shortToken` | HTS claim tokens. A buyer must associate both before the first fill or redeem. |
| `version` | 1: one fixed house maker. 2: anyone can quote (order book). 3: v2 plus a taker fee, quorum settlement and void. |
| `feeBps`, `threshold`, `publishers`, `voided` | Present on v3 only. `feeBps` 50 = 0.5%. |
| `payouts` | `null` until settled, then the per-claim payout for each side. |
| `underlying.kind` | See [market-kinds.md](/skill-references/market-kinds.md). |
| `underlying.paysMoreIf` | Plain-language "pays more if ..." line. Show it. |
| `underlying.price` | `{ unit, label, baseline, current, lower, upper, decimals }`: the price at open, now, and the band edges as real prices. `null` for blends or before the first reading. Display only. |
| `underlying.basisRisk` | Plain-language limit of the proxy. Show it. |
| `underlying.threshold` | Present on threshold markets only. |
| `hashscanUrl` | The contract on HashScan. |

## POST /v1/quotes

Request: `{ "market": "0x...", "side": "LONG" | "SHORT", "units": 1..10, "taker": "0xYourAddress" }`

Response (real, v2 market, 2 units):

```json
{ "market": "0x10d8...8b",
  "quote": { "side": "LONG", "maxUnits": "2", "unitPriceMicros": "318750", "validUntil": 1796556434,
             "nonce": "3613451201823996588", "taker": "0x...dEaD", "maker": "0xCE39...7A77", "signature": "0x4b77..." },
  "source": "house", "maker": "0xce39...7a77",
  "fairMicros": "312500", "spreadBps": "200", "totalMicros": "637500", "indexE6": "100000000",
  "evidenceHash": "0x9eea..." }
```

- `unitPriceMicros` is fair value plus 2%. `totalMicros` is `unitPriceMicros * units`.
- v3 adds `feeBps`, `feeMicros` and `totalWithFeeMicros`. The user pays `totalWithFeeMicros`.
- v2 and v3: `maker` is the account that signed. The fill must carry exactly that maker. `source` is `house` or `book`.
  v1 quotes have no `maker`.
- `taker` may be `0x000...0` on an open book quote. Use `quote.taker` as returned.
- Valid until `validUntil` (about 60 seconds). Up to 10 units. 10 quotes per address per minute.

Errors: `400 invalid_request`, `400 units_over_cap` (body has `maxUnits`), `404 market_not_found`,
`409 market_closed | insufficient_maker_inventory (body has "available") | no_anchored_index`, `429 rate_limited`, `503 quotes_disabled`.

## Fill and redeem (signed by the user's wallet)

1. `USDC.approve(market, total)` where `total` is `totalMicros` (`totalWithFeeMicros` on v3).
2. `market.fill(quoteTuple, signature, units, total)`. `side` is 0 for LONG, 1 for SHORT.
   Tuple: v1 `(side, maxUnits, unitPriceMicros, validUntil, nonce, taker)`; v2 and v3 add `maker` last.
3. After `status` is `settled`: `claimToken.approve(market, units)`, then `market.redeem(side, units)`. `payouts()` is a view.

A complete signer example: `apps/server/src/examples/agent-hedge.ts` in the repo.

## Other read-only endpoints

| Endpoint | Returns |
| --- | --- |
| `GET /v1/markets/:address` | One market. |
| `GET /v1/markets/:address/trades` | Fills decoded from `TradeFilled` events, with HashScan links. |
| `GET /v1/positions/:address` | USDC balance and claims for an address. `valueKind` is `mark` before settlement and `redeemable` after. |
| `GET /v1/book/:market` | Live maker quotes (v2 and v3), cheapest first, plus indicative house prices. |
| `GET /v1/index` | Latest anchored snapshot with its manifest. |
| `GET /v1/index/history/:seriesId` | Every anchored reading for a series. |
| `GET /v1/index/evidence/:hash` | The exact canonical bytes anchored on HCS. |
| `GET /v1/proof/:seriesId` | The reference agent's runs as a proof chain. See SKILL.md section 6. |
| `GET /v1/runway` | The reference agent's declared exposures, coverage and a labeled simulation. |
| `GET /v1/settlement/:address` | v3 only: phase and what is needed to relay settle or void. |
| `GET /v1/books` | Ledger of paid data and advice sales. |
| `POST /v1/advise` | Paid Hedge Advisor (x402). See [AGENTS.md](https://github.com/nesu-code/Hedgent/blob/main/docs/AGENTS.md). |

Full detail: [API.md](https://github.com/nesu-code/Hedgent/blob/main/docs/API.md).
