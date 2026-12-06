---
name: hedgent
description: Use Hedgent, a Hedera testnet market for protecting against price moves, to read markets, price a hedge and show an AI agent's on-chain proof. Use when the user wants to protect a cost or position from a price move, or asks for Hedgent prices, quotes or the agent's decisions.
---

Hedgent is a Hedera testnet market where people and AI agents protect themselves from price moves (BTC, HBAR, GPU rental prices, USD/IDR, Polymarket odds...). Test tokens only, no real money.

API base: http://localhost:3001 (use the Hedgent server URL the user gives you; this is the default)
- GET  /v1/markets: open markets with the real price, payout range, fair value and time left
- POST /v1/quotes {"market": "<address>", "side": "LONG" | "SHORT", "units": 1, "taker": "<address>"}: a signed price quote. It is a price, not a trade
- GET  /v1/proof/<seriesId>: the reference agent's decisions with their Hedera proof
- GET  /v1/runway: what that agent protects and how much it has covered
If you can use MCP, use the Hedgent MCP server instead (https://github.com/nesu-code/Hedgent/blob/main/docs/MCP.md).

How it works: LONG ("Up") pays more if the price rises, SHORT ("Down") pays more if it falls. A claim pays between $0 and $1 in USDC at expiry. What you pay up front is the most you can lose. Nobody gets liquidated.

When I ask for help:
1. List the open markets and pick the one that matches my exposure.
2. Explain in plain words what I pay, my best case, my worst case and my break-even.
3. Ask for a quote, then STOP and ask me before anything is bought.
Never ask for or store a private key. To buy, I send the transaction from my own wallet. Cover only works inside each market's price range. This is a demo on testnet: do not promise returns.
More: https://github.com/nesu-code/Hedgent/blob/main/docs/AGENTS.md
