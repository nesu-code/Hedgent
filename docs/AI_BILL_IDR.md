# My AI bill is in USD, my currency is falling

Testnet demo of the `usd-idr` market. The point is a real, relatable problem, not a claim that this is production
treasury software.

## The problem, in numbers

Many companies in Indonesia give employees Claude seats. The seats are priced in USD; the budget is in rupiah. The
rupiah keeps weakening (about Rp 18,400 per USD and rising), so the bill in rupiah grows with no change in usage.

| | |
|---|---|
| Seats | 40 x $30 x 12 months = **$14,400 a year** |
| At Rp 18,400 per USD | about Rp 265 million |
| At Rp 20,000 per USD | about Rp 288 million (+Rp 23 million, +8.7%) |

Nothing changed except the exchange rate.

## What Hedgent does

You buy **Rises** claims on the `usd-idr` market. Rises means USD/IDR goes up, so the rupiah is weaker, which is
exactly when your USD bill costs more rupiah.

- You pay a **capped premium up front**. The most you can lose is that premium.
- The payout is in **USDC** at expiry. There is no liquidation and no margin call.
- The price is Rp per USD (display "Rp 18,413"), the median of four public sources (below), settled and anchored on
  Hedera Consensus Service like every other market.

Create the market (operator, testnet):

```sh
pnpm --filter @hedgent/server market:create --kind usd-idr --band-lower-pct 95 --band-upper-pct 111 \
  --contract-version 3 --duration 604800
```

At an opening rate of Rp 18,400 that is a band of about Rp 17,480 to Rp 20,424. The Rises claim opens at
(100 - 95) / 16 = about $0.31, a best case of about 3.2x; Falls opens at about $0.69.

## Worked example

Use a round band, Rp 17,500 to Rp 20,500, around Rp 18,400. A Rises claim pays $0 at Rp 17,500 or less, $1 at
Rp 20,500 or more, and scales in between. At the open it costs about **$0.30**.

Buy 2,100 claims: premium about **$630**, which is about **4.4%** of the $14,400 annual bill.

| USD/IDR at expiry | Extra cost of the bill (USD, at the new rate) | Payout, 2,100 claims | Payout minus the $630 premium |
|---|---|---|---|
| 18,400 (no move) | $0 | $630 | $0 |
| 19,000 | $455 | $1,050 | $420 |
| 19,500 | $812 | $1,400 | $770 |
| 20,000 | $1,152 | $1,750 | $1,120 |
| 20,500 or more | $1,475 at 20,500 | $2,100 (cap) | $1,470 |
| 17,500 or less | savings on the bill | $0 | -$630 (the premium, the most you lose) |

Read it as: at Rp 19,500 the bill costs about $812 more, and the hedge nets about $770 after its premium. At
Rp 20,500 the hedge nets about $1,470 against $1,475 of extra cost. If the rupiah strengthens, you lose the
premium and your bill got cheaper. Prices exclude the market's spread and taker fee, which add to the premium.

The server sizes this for you from a declared exposure (`docs/exposures.example.json`, `claude-seats-idr`): claims =
`valueUsd x hedgeRatioPct x band width in index points / 10,000`. On the 95-111 band that is 14,400 x 100% x 16 /
10,000 = 2,304 claims. The band only covers rupiah moves between its two edges; beyond Rp 20,424 the payout stays
at $1 per claim and further weakening is not covered.

## Where the number comes from

Rises/Falls settle on a median of four public sources, no keys: open.er-api.com and Frankfurter (ECB reference
rates), both about **once a day**; Coinbase exchange-rates and Indodax USDT/IDR (USDT treated as USD, usually a
little above the official rate), both **live**. Three of four must remain after any source more than 2% from the
median is dropped. Daily sources up to 4 days old (ECB weekends) still count. The index is smooth and hard to
push, but slow: an intraday move may not show until the daily sources update.

## Honest limits

- It is **testnet**. Nothing here protects real money.
- The payout is **USDC**. Turning USDC into rupiah is a step outside the system, with its own cost and rate.
- A one-week market must be **rolled monthly** (or similar) to cover a yearly bill; each roll is priced fresh.
- The index is a spot reference, not the rate your bank charges you; the difference is basis risk.
- Rules for crypto and FX derivatives in Indonesia need checking with your finance and compliance team. This is
  not legal advice.
- **Simpler hedges exist and are the real answer for most companies today**: prepaying USD, or a bank forward.
  Hedgent is the capped-premium alternative: no lock-in, you can only lose the premium, and the price is public.
