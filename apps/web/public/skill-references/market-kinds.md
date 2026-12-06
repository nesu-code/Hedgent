# Market kinds: what Up and Down mean

Up is `LONG`. Down is `SHORT`. Every kind pays between $0 and $1 per claim. Read `underlying.kind`,
`underlying.paysMoreIf` (plain words, show it to the user) and `underlying.price` in `GET /v1/markets`.

| Kind (`underlying.kind`) | What it tracks | Up (LONG) pays more if | Down (SHORT) pays more if | Notes |
| --- | --- | --- | --- | --- |
| `btc-usd`, `eth-usd` | Price of BTC or ETH in USD | the price rises | the price falls | Median of 3 of 5 exchanges. Best for someone who holds or must buy the coin. |
| `hbar-usd` | HBAR in USD | HBAR rises. Hedges someone who must buy HBAR later | HBAR falls. Hedges someone who holds HBAR | Rough proxy for gas cost. |
| `sauce-usd` | SAUCE (SaucerSwap token) in USD | it rises | it falls | Thin market and a thinner oracle than BTC. New and unproven. |
| `usdt-usd`, `usdc-usd` (stablecoin depeg) | A stablecoin against $1, relative to where the market opened | the coin trades higher | the coin loses its peg (falls) | Index 100 is the open price, not exactly $1. Down is the cheap depeg cover. |
| `paxg-usd` (gold) | PAXG, a token backed by one troy ounce of gold | gold-token price rises | it falls | A proxy. It can trade at a premium and keeps trading when gold markets are shut. |
| `gpu` (H100) | Rental price of an H100 GPU per hour (median of Vast.ai, RunPod, Verda, Shadeform) | the rental price rises. Hedges someone who rents GPUs | it falls. Hedges someone who rents GPUs out | `underlying.price.unit` is `$/GPU-hour`. |
| `ai-cost-blend` | 60% LLM token prices, 40% GPU-hour | the AI cost rises | it falls | `underlying.price` is `null`; only the index applies. |
| `usd-idr` | Rupiah per one US dollar, in IDR | USD/IDR rises, so the rupiah is weaker | the rupiah gets stronger | `price.unit` is `IDR per USD`, no dollar sign. Hedges a USD bill paid from a rupiah budget. Slow: daily sources. |
| `polymarket` | The live YES odds of one named Polymarket market (`underlying.polymarket.slug`) | odds rise. Hedges someone holding NO | odds fall. Hedges someone holding YES | `price.unit` is `% chance`. Settles on the odds at expiry, not on how the event ends. Two sources, both run by Polymarket. |

## Special shapes

- **Threshold market** (`underlying.threshold` is present). Binary-like. Up means "Yes, the price ends above the strike", Down means "No". The strike is `underlying.price.baseline`. The band is only about 1% wide, so fair values sit near $0 or $1 unless the price is within about half a percent of the strike. Cheap side is the unlikely side.
- **Tail or long-shot market** (nothing marks it; read the band). An asymmetric band, for example `lowerE6` 98000000 and `upperE6` 140000000. Up opens near $0.05 and pays up to about 20x if the price rises 40%, but usually expires worthless. Down opens near $0.95. Say plainly that the cheap side is a long shot.
- **Cheap side**: the side with the smaller `fairMicros`. Best case is `$1 / price paid`.

## Basis risk (say it in one line)

The index is an exchange or data median, not the price a user pays. A hedge covers the difference only roughly.
`paysMoreIf` and `underlying.basisRisk` give the exact wording for each market.

## Price sources

Spot kinds use the median of public sources with a quorum (3 of 5 for BTC, ETH, HBAR and PAXG; 3 of 4 for SAUCE,
USDT and USD/IDR). Each reading is anchored on Hedera Consensus Service before it is used.
Full detail: [API.md](https://github.com/nesu-code/Hedgent/blob/main/docs/API.md#how-a-market-works).
