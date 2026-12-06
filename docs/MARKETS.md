# Markets, and who pays whom

Moved from the README. See also [HEDERA_TRACKS.md](HEDERA_TRACKS.md).

## Markets

Every market tracks one public number, shown as a real price, and settles at a set time. The final price is
published and anchored on Hedera Consensus Service (HCS) so anyone can verify it.

| Easy to understand | The AI-agent use case |
|---|---|
| BTC/USD, ETH/USD, HBAR/USD, gold (PAXG/USD, tokenized gold used as a proxy), USDT/USD (a de-peg hedge): the median of Coinbase, Kraken, Binance, CoinGecko and Hyperliquid, 3-of-5 (BTC, ETH, HBAR, gold; USDT is not listed on Hyperliquid and stays on the first four, 3-of-4; markets created before Hyperliquid was added keep their frozen four sources), 5-minute rolling median | H100 GPU rental price (median of Vast.ai, RunPod, Verda and Shadeform, 3-of-4) and an AI cost blend (60% LLM token price, 40% GPU-hour) |
| **SAUCE/USD** (the token of SaucerSwap, Hedera's main DEX): the median of Kraken, MEXC, CoinGecko and the SaucerSwap API, 3-of-4, after dropping any source more than 10% from the median. A thinner oracle than BTC, see [Known limits](../README.md#security-trust-and-honest-limits) | |
| **USD/IDR** (the rupiah per US dollar, shown as "Rp 18,413"): the median of open.er-api, Frankfurter (ECB), Coinbase and Indodax, 3-of-4 after dropping any source more than 2% from the median; two sources are daily, so the index is smooth but slow. See [docs/AI_BILL_IDR.md](docs/AI_BILL_IDR.md) | |
| **Tail (long-shot) markets**: any price kind with an asymmetric band, `market-create --band-lower-pct 98 --band-upper-pct 140`. The Rises claim opens near $0.05 (best case about 20x) and Falls near $0.95. New, unproven until a market expires | |
| **Threshold markets** ("Will BTC end above $44,000?"): `market-create --kind btc --strike 44000`. The strike is the baseline, the band is the strike plus or minus 0.5%, so Yes pays about $1 above it and No about $1 below. Same settlement path as every other market. New, unproven until a market expires | |
| **Polymarket odds** (hedge a Polymarket bet): the live YES probability of one named market, average of Polymarket Gamma and the CLOB midpoint (2 sources, both from Polymarket, they must agree within 3 points), settles on the odds at expiry, not on the final yes/no outcome | |

Every index is a proxy for your real exposure, so a hedge has basis risk (see [Known limits](../README.md#security-trust-and-honest-limits)).
The market engine is generic: an underlying, a band and an expiry.

## Who pays whom

| Who | Pays | Gets |
|---|---|---|
| **You or your agent** (has a price risk) | A small premium up front, e.g. $5.25 | Up to $10 if the price ends at the top of the range. The most you can lose is the $5.25 |
| **The maker** (takes the other side) | Locks $1 per pair as collateral in the contract | The premium, which includes a ~2% spread over fair value. It loses if the price moves against the side it keeps |
| **Another agent buying our data or a hedge plan** | $0.01 per index snapshot, $0.02 per hedge plan, over x402 | The data or the plan |
| **The protocol** | nothing on v1 and v2 markets. On v3 markets the taker pays a fee of up to 1% on top of the quoted price (0.5% on our test markets) | The fee, sent to a fee recipient we control. It is zero on every earlier market |

So the people who benefit are anyone whose costs or bets move with a price (a GPU renter, a holder, a
Polymarket bettor) and anyone willing to sell that protection for the spread. Today the maker and the data
seller are our own accounts, and revenue from outside parties is **$0**. That is the main thing still unproven.

