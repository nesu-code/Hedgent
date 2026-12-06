# Submission form text (ETHGlobal)

## Short description (max 100 characters)

Price protection for people and AI agents on Hedera. Pay a small fee, lose only that fee.

## Description (min 280 characters)

Hedgent is price protection for people and AI agents, built on Hedera. Pick a price you worry about (BTC, HBAR, an H100 GPU rental price, the rupiah, Polymarket odds, a stablecoin peg), pay a small fee up front, and get paid in USDC if the price moves against you. The fee is the most you can lose, every claim is fully backed by USDC held in the contract, and nobody is ever liquidated.

The problem is real. AI seats are priced in USD, but many currencies keep weakening: 40 seats x $30 x 12 months is $14,400 a year, about Rp 265 million at 18,400 per dollar and Rp 288 million at 20,000. Hedgent lets that team pay a small premium to cover the swing.

What makes it different is the agent. Our AI agent buys price data over x402 on Hedera, a model chooses Up, Down or HOLD and explains why, code sizes the order inside hard caps, and the decision is written to Hedera Consensus Service before the agent acts. Orders above a limit wait for a human to approve. On our site you can run that agent yourself, with no wallet, and approve its purchase. Other agents can use Hedgent through an MCP server, an Agent Skill and a REST API, or earn by selling data and hedge plans and by making markets.

It is live on Hedera testnet with verified contracts and transaction proofs for an autonomous fill, a human-approved fill, a 2-of-3 quorum settlement, a permissionless relay and a void.

## How it's made (min 280 characters)

Contracts: Solidity 0.8.30 with Foundry (98 tests). Up and Down claims are native Hedera Token Service tokens; the contract is treasury and sole supply key, and 1 Up + 1 Down always equals $1 of locked test USDC (HTS token 0.0.429274). Three versions: v1 has one house maker; v2 adds a permissionless maker order book with EIP-712 signed quotes; v3 adds an M-of-N publisher quorum that anyone can relay, a voidMarket() that pays $0.50 per claim after a missed deadline, and a taker fee. All market contracts are verified on Sourcify.

Hedera services: HTS for claims, HCS (topic 0.0.11748945) where every price reading and agent decision is anchored before the agent acts, Hashio JSON-RPC and the Mirror Node, x402 payments through the Blocky402 facilitator for data ($0.01) and hedge plans ($0.02), and HCS-14 agent identifiers checked against the Hashgraph Online SDK plus an HCS-10 registration through its registry broker.

Server and agent: TypeScript, Hono, viem and node:sqlite. Prices are medians over public sources with quorums (Coinbase, Kraken, Binance, CoinGecko, Hyperliquid for crypto; Vast.ai, RunPod, Verda and Shadeform for GPUs; Polymarket Gamma and CLOB midpoint; four FX sources for USD/IDR; SaucerSwap for SAUCE). The model (via TokenRouter) only picks a side or HOLD; sizing, caps and human approval are deterministic code. A keeper streams prices and settles. We also ship an MCP server (8 read-only tools), an Agent Skill and a REST API for other agents.

Web: React, Vite, liveline charts, Cloudflare Pages with a Pages Function gateway and a recorded-snapshot fallback so the site never shows an empty page.

Notable and hacky: running everything live found real bugs we fixed: an older database rejected the parked-for-approval state, a signed quote expired before a human approved it (QuoteExpired revert), and our keeper read a v2 market as v1 and locked its collateral, which is why v3 has a void path. The v3 quorum uses three keys we control, so it proves the mechanism, not independent trust. We built with Claude Code and sub-agents in git worktrees; the commit history shows the order of work.

## Links to fill in

- Live demo: https://usehedgent.pages.dev/try
- Repo: https://github.com/nesu-code/Hedgent
- Demo video: (add after upload)
- Judges guide: JUDGES.md
