# Hedgent

**Price protection for people and AI agents.**

Pay a small fee now to protect yourself from a price swing (crypto, GPU costs, the rupiah and more). You can lose
only that fee, and an AI agent can buy the protection for you. Built on Hedera testnet, test tokens only.

![Hedera testnet](https://img.shields.io/badge/Hedera-testnet%20(chain%20296)-8259EF)
![ETHGlobal](https://img.shields.io/badge/ETHGlobal-Agentic%20Markets-black)
![Solidity](https://img.shields.io/badge/Solidity-0.8.30-363636)
![TypeScript](https://img.shields.io/badge/TypeScript-Node%2024-3178C6)
![Server tests](https://img.shields.io/badge/server%20tests-306%20passing-brightgreen)
![Contract tests](https://img.shields.io/badge/forge%20tests-98%20passing-brightgreen)
![Sourcify](https://img.shields.io/badge/contracts-verified%20on%20Sourcify-blue)
![x402](https://img.shields.io/badge/payments-x402-orange)
![MCP](https://img.shields.io/badge/MCP-8%20read--only%20tools-informational)
![Agent Skill](https://img.shields.io/badge/Agent%20Skill-hedgent-informational)

**[Try it live, no wallet needed](https://usehedgent.pages.dev/try)** | [Markets](https://usehedgent.pages.dev/markets) | [Agent console](https://usehedgent.pages.dev/console) | [Demo video](#demo-video) | [Judges guide](JUDGES.md) | [Skill](skills/hedgent/SKILL.md) | [MCP](docs/MCP.md) | [API docs](docs/API.md)

Hedgent is an open market on Hedera testnet where a person (browser wallet) or an AI agent (its own key) buys
capped, fully USDC-backed claims on a price. Test tokens only, no real money.

<table>
<tr>
<td width="33%"><img src="docs/img/markets.png" alt="Markets list with real prices"><br><sub><b>Markets.</b> Open markets as questions, with the real price.</sub></td>
<td width="33%"><img src="docs/img/trade.png" alt="Trade screen with Protect panel"><br><sub><b>Protect.</b> Best case, worst case and break-even before you pay.</sub></td>
<td width="33%"><img src="docs/img/console.png" alt="Agent console with decisions and proof"><br><sub><b>Agent console.</b> Every decision, its reason, the guardrail result, Hedera links.</sub></td>
</tr>
</table>

## Try it now (2 minutes, no setup)

1. **Open [usehedgent.pages.dev/try](https://usehedgent.pages.dev/try).** Pick a price you worry about, choose Up or Down, see exactly what you pay and what you get. No wallet needed.
2. **Run our AI agent yourself** (step 5 on that page): it pays for price data over x402, a model decides, the decision is written to Hedera, and if it wants to buy, **you** approve or deny the order. Every step has its Hedera proof link. The [Agent console](https://usehedgent.pages.dev/console) keeps the history.
3. **Have a wallet?** Click Up or Down on [Markets](https://usehedgent.pages.dev/markets) and buy with test tokens (faucet links are on the page).
4. **Check it on Hedera:** the [judges guide](JUDGES.md) lists every transaction as a HashScan link.
5. **Give it to your own agent:** press **Copy prompt** on the site, or `npx skills add nesu-code/Hedgent --skill hedgent`.

If the live server is offline, the site shows a recorded snapshot of real testnet data with a banner saying so.

### Demo video

The 3-minute walkthrough: [watch it here](#demo-video) (link added when uploaded). Script: [docs/DEMO.md](docs/DEMO.md).

## The problem, in numbers

| Your bill | The risk | The numbers |
|---|---|---|
| **AI seats in USD, budget in rupiah** | The rupiah weakens, usage is unchanged | 40 seats x $30 x 12 = **$14,400 a year**. At Rp 18,400 per USD that is about Rp 265 million. At Rp 20,000 it is about Rp 288 million (+8.7%) |
| **GPU rental** | The H100 hourly price rises | A 7-day H100 market pays $1 per claim at the top of its band and $0 at the bottom; a price rise is a cost you can offset |
| **A crypto bag** | The price falls | Buy Down claims on BTC, ETH, HBAR or gold; the premium is the most you can lose |

**What Hedgent does:** you pay a **capped premium** up front, you are **never liquidated** (no margin, no
margin calls), and the payout is in **USDC** at expiry. For the rupiah example, about $630 (4.4% of the bill)
buys cover that pays up to $2,100. Worked table and limits: [docs/AI_BILL_IDR.md](docs/AI_BILL_IDR.md).

## How it works

Each market tracks one public price and settles at a set time. You buy **Up** (pays more as the price rises)
or **Down** (pays more as it falls). A claim pays between $0 and $1 inside the market's price range. One Up
plus one Down always equals $1, which is why every claim is fully backed.

```mermaid
flowchart LR
  A[Market: price range low to high, expiry] --> B{Final price}
  B -- at or below low --> C[Up pays $0, Down pays $1]
  B -- between --> D[Up pays a share, Down pays the rest]
  B -- at or above high --> E[Up pays $1, Down pays $0]
  F[1 Up + 1 Down = $1 locked in the vault] --> A
```

**Worked example (the H100 market at its opening price of $2.96 per hour):** the payout range is $2.22 to $3.69 per hour and an Up claim costs about $0.51.

| Final H100 price | Up claim pays | You paid | Result per claim |
|---|---|---|---|
| $2.22 or less | $0.00 | $0.51 | -$0.51 (the most you can lose) |
| about $2.96 | $0.50 | $0.51 | about -$0.01 |
| $3.69 or more | $1.00 | $0.51 | +$0.49 |

Prices exclude the market's spread and taker fee. Claims are native Hedera Token Service tokens.

## Markets

Every market shows a real price and settles on a median of public sources, anchored on HCS. Create with
`market:create --kind <kind>` ([details](docs/MARKETS.md)).

| Kind | Sources (quorum) | Price unit | Up means | Down means |
|---|---|---|---|---|
| `btc`, `eth`, `hbar` | Coinbase, Kraken, Binance, CoinGecko, Hyperliquid (3 of 5) | USD | price rises | price falls |
| `gold` | same five, PAXG/USD token as a gold proxy (3 of 5) | USD per PAXG | gold rises | gold falls |
| `usdt-peg`, `usdc-peg` (depeg shield) | first four of the above (3 of 4) | USD (USDC market band: 95 to 100.3) | stablecoin rises | stablecoin de-pegs |
| `h100` | Vast.ai, RunPod, Verda, Shadeform (3 of 4) | USD per GPU-hour | rental price rises | rental price falls |
| `llm` | 60% LLM token price, 40% GPU-hour blend | index | AI cost rises | AI cost falls |
| `polymarket` | Polymarket Gamma and CLOB midpoint (2, within 3 points) | YES probability, 0 to 100 | odds rise | odds fall |
| `usd-idr` | open.er-api, Frankfurter, Coinbase FX, Indodax (3 of 4, 2% cut) | Rp per USD | rupiah weakens | rupiah strengthens |
| threshold (`--kind btc --strike N`) | as `btc` | USD, band = strike +/- 0.5% | Yes: ends above | No: ends below |
| tail / long shot (`--band-lower-pct 98 --band-upper-pct 140`) | as the base kind | as base | cheap side, about 20x best case | the expensive side |
| `sauce` | Kraken, MEXC, CoinGecko, SaucerSwap (3 of 4, 10% cut) | USD | SAUCE rises | SAUCE falls (thin oracle) |

<details>
<summary>Open markets right now (from <code>GET /v1/markets</code>, 2026-12-06)</summary>

| Series | Kind | Contract |
|---|---|---|
| `btc-v2-demo3` | BTC, 5 hours | [`0x888e...7406`](https://hashscan.io/testnet/contract/0x888e2b68b22c9f6fab8102bc73fa7fbd0ab27406) |
| `btc-tail-7d` | BTC long shot | [`0xc70c...8546`](https://hashscan.io/testnet/contract/0xc70cc9ea07eb902e30e3c1def6503bd2085a8546) |
| `btc-above-7d` | BTC above $44,600 (threshold) | [`0x2167...5d17`](https://hashscan.io/testnet/contract/0x2167d4b9098b50e59b477b174d43c57086f85d17) |
| `sauce-7d` | SAUCE/USD | [`0x70e0...782e`](https://hashscan.io/testnet/contract/0x70e0dcd8bef5971b53516f88a840becb7b34782e) |
| `usdc-depeg-7d2` | USDC depeg shield | [`0x7c8a...d03c`](https://hashscan.io/testnet/contract/0x7c8a8a25737c19e5f8b8b725f1cc667c0f2ed03c) |
| `usd-idr-7d` | USD/IDR | [`0x10d8...2b8c`](https://hashscan.io/testnet/contract/0x10d8ad6d7ee032ee8b94b971b6a73416f7a82b8c) |
| `h100-7d` | H100 GPU rental (v1) | [`0x7fa9...9914`](https://hashscan.io/testnet/contract/0x7fa92e64b8951dec7fa127f4c44fe9aacd1d9914) |
| `pm-h100-jan27` | Polymarket odds | [`0xB1E7...a6e0`](https://hashscan.io/testnet/contract/0xb1e7b8f1946276effb70dbcd47f5cc0ecd91a6e0) |
| `hbar-v2-7d` | HBAR/USD | [`0xA63A...70A8`](https://hashscan.io/testnet/contract/0xa63a95ec05cbdf2efad07bb1ad55ca99ebe570a8) |

</details>

Every index is a proxy for your real exposure, so a hedge has basis risk. Tail and threshold markets are new and
untested through expiry on testnet beyond the proofs below.

## The agent

```mermaid
sequenceDiagram
  participant Agent as Hedger agent
  participant API as Hedgent API
  participant LLM as Model
  participant HCS as Hedera HCS
  participant M as Market contract
  Agent->>API: buy index snapshot ($0.01, x402)
  API-->>Agent: 402, then data after payment
  Agent->>LLM: signals + exposure profile
  LLM-->>Agent: Up / Down / HOLD + reason
  Agent->>Agent: guardrails (size in code, caps, human approval above a limit)
  Agent->>HCS: anchor the decision first
  Agent->>M: fill the signed quote
  Agent-->>API: proof (decision, fill, payments) in /console
```

The model only picks a side or HOLD. Code sizes the order and enforces the caps. Decision logic:
[apps/server/src/agent/README.md](apps/server/src/agent/README.md).

| Agent | What it does | Code |
|---|---|---|
| **Hedger** | Loops open markets with an exposure profile, buys data over x402, asks the model, sizes in code, anchors on HCS, fills | `apps/server/src/cli/agent.ts`, `agent/decision.ts`, `agent/policy.ts`, `agent/exposure.ts` |
| **Hedge Advisor** | Other agents pay $0.02 over x402 for a hedge plan (code computes it, the model writes the rationale) | `apps/server/src/advisor/`, `payments/advisor.ts` |
| **House maker** | Signs fair value plus spread EIP-712 quotes, limited by live inventory | `apps/server/src/market/quote-routes.ts` |
| **Maker agents** | Any key mints a pair and posts signed quotes to an order book (v2) | `market/book.ts`, `src/examples/agent-maker.ts` |
| **Speculator** | Independent key, public API only; momentum or fade (implemented, not run live) | `src/examples/agent-speculator.ts` |
| **Keeper** | Streams the live price into open markets, settles after expiry | `apps/server/src/cli/keeper.ts` |
| **Relay** | Anyone relays publisher signatures to settle a v3 market | `apps/server/src/cli/relay.ts` |
| **MCP server** | 8 read-only tools for Claude Desktop, Claude Code, Cursor | `apps/server/src/mcp/`, [docs/MCP.md](docs/MCP.md) |
| **Skill** | Teaches any agent to read markets, quote and show proof | [skills/hedgent/SKILL.md](skills/hedgent/SKILL.md) |

## Built on Hedera

| Hedera service | What we use it for | Code | Example |
|---|---|---|---|
| **HTS** | Up and Down claims are native zero-decimal tokens; the vault is treasury and sole supply key | `contracts/src/` | [`0x2164...8FD4`](https://hashscan.io/testnet/contract/0x2164d008d3802335b89c398f5eeedab95e3f8fd4) |
| **HCS** | Every price reading and agent decision is anchored; topic `0.0.11748945` | `apps/server/src/chain/hcs.ts` | [topic](https://hashscan.io/testnet/topic/0.0.11748945) |
| **x402 on Hedera** | Data ($0.01) and plans ($0.02) paid in test USDC `0.0.429274` via the Blocky402 facilitator | `apps/server/src/payments/x402.ts` | [`0.0.7162784-1796512792-945889797`](https://hashscan.io/testnet/transaction/0.0.7162784-1796512792-945889797) |
| **EVM via Hashio** | Market contracts, chain id 296, RPC `https://testnet.hashio.io/api` | `apps/server/src/chain/rpc.ts` | [`0x7b1f...6691`](https://hashscan.io/testnet/transaction/0x7b1f0f65c49cf4bee6d98327bdd00f0de9359043dcd503b75abbabc0dbd26691) |
| **Mirror Node** | Reconcile fills, read HCS messages, check token keys | `apps/server/src/chain/explorer.ts` | `curl https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11748945/messages?limit=3&order=desc` |
| **HCS-14 / HCS-10 identity** | HCS-14 UAIDs match the Hashgraph Online SDK byte for byte; the hedger is an HCS-10 agent in the HOL registry broker. No on-chain HCS-11 profile (the SDK services did not respond). No ERC-8004 | `apps/server/src/agent/identity.ts`, [docs/AGENT_IDENTITY.md](docs/AGENT_IDENTITY.md) | [message #590](https://hashscan.io/testnet/topic/0.0.11748945) |
| **Agent Accounts** | **Not integrated.** Early access only; caps are enforced in server code | [docs/AGENT_ACCOUNTS.md](docs/AGENT_ACCOUNTS.md) | none |

Track-by-track status: [docs/HEDERA_TRACKS.md](docs/HEDERA_TRACKS.md).

## Evidence on Hedera testnet

All of it ran on Hedera testnet with test tokens. Full list and a mirror-node check: [JUDGES.md](JUDGES.md).
Hashes are shortened; each links to HashScan.

| What happened | Transaction | Context |
|---|---|---|
| **Autonomous loop fill:** HOLD, HOLD, then SHORT, order filled | [`0x7b1f...6691`](https://hashscan.io/testnet/transaction/0x7b1f0f65c49cf4bee6d98327bdd00f0de9359043dcd503b75abbabc0dbd26691) | decisions on [HCS topic](https://hashscan.io/testnet/topic/0.0.11748945) |
| **x402 data purchase:** $0.01 for the index | [`0.0.7162784-...-945889797`](https://hashscan.io/testnet/transaction/0.0.7162784-1796512792-945889797) | payer is our own account |
| **x402 Advisor plan:** $0.02 | [`0.0.7162784-...-934861226`](https://hashscan.io/testnet/transaction/0.0.7162784-1796513192-934861226) | payer is our own account |
| **Fully autonomous run from the public demo page (/try):** the agent paid for data over x402, decided Up (HCS message 1350), and filled the order with no human step | [`0x48a0...2bab`](https://hashscan.io/testnet/transaction/0x48a05fa99dc46e86a11ecb700fe999ee500f36836b30e28232ae755ef5d92bab) | decision on HCS, sequence 1350 |
| **Run from the public demo page with approval switched on (/try):** the agent paid for data, decided Up, parked the order, a person approved, it filled | [`0xe7a3...21c9f`](https://hashscan.io/testnet/transaction/0xe7a36fcdb55da912fb2ad406e6cdb2916ff45501c3de635fa2f8e3e8a3c21c9f) | decision on HCS, sequence 1121 |
| **Human approval fill:** order above the cap parked, a person approved | [`0xe994...dfa7`](https://hashscan.io/testnet/transaction/0xe994ada2f91d83be4043a51f39634999277e9663dcb0129d9af62d0609a0dfa7) | parked decision on HCS, sequence 745 |
| **Second maker (v2):** a different wallet bought from an order book | [`0x24ca...0e05`](https://hashscan.io/testnet/transaction/0x24caee476cdbfbe35ed0eab32e884e62aa821b71c7a1c4e0f99d9a0040280e05) | market [`0xa2E1...4046`](https://hashscan.io/testnet/contract/0xa2e134614fff00c64259d131beb5e14bdd994046) |
| **Keeper settlement (v2)** | [`0x07c8...8d38`](https://hashscan.io/testnet/transaction/0x07c84eea88cdf4d9f1155c28dfde36716d182e0cc5172fca9e9470099ea38d78) | market [`0x9d4A...eD73`](https://hashscan.io/testnet/contract/0x9d4aee6c020e011678f1a905f24ea38646c7ed73) |
| **v3 quorum settle:** 2 of 3 publisher signatures | [`0x5e46...fc62`](https://hashscan.io/testnet/transaction/0x5e46ab36040ab95ee75dc4c1745cb0df626533d873ee06f48b4e7f089984fc62) | market [`0x24db...3a7a`](https://hashscan.io/testnet/contract/0x24db59824ee8175c05cf7e0c9acd1b80ca6e3a7a) |
| **v3 permissionless relay:** sent by third-party account `0.0.11761105` | [`0xc483...7f7c`](https://hashscan.io/testnet/transaction/0xc4830aa8dafede31bfa3c6efde76869de220144eb2a5efc3bfe93f332d137f7c) | market [`0x916C...D13e`](https://hashscan.io/testnet/contract/0x916C18Ae1F19511ff71e2A6Ba188D7756243D13e) |
| **v3 void:** nobody settled, every claim paid $0.50, vault ended at 0 | [`0x252a...2c6f`](https://hashscan.io/testnet/transaction/0x252a0fa7f0404cc9bd8a356248c43e7e4b747dc414b65e9b768f1ce76b0b2c6f) | market [`0xe50c...3f4d`](https://hashscan.io/testnet/contract/0xe50ced98a83490bbd616179a076c8f3943113f4d) |
| **v3 fee fill:** 2,500 fee on a 500,000 quote | [`0x1a54...80b6`](https://hashscan.io/testnet/transaction/0x1a547c8c65d9d0b102213bfd3ef8c1dbe4e3cd0aae59111f11b79b6d0cdb80b6) | 0.5% on test markets |
| **Keeper settle, Polymarket odds market** (5 min) | [`0x8ac2...99b6`](https://hashscan.io/testnet/transaction/0x8ac2543395cc35ac4d7bfec5045c5c9c26b4b69444fc95cad04fa1edd03b99b6) | market [`0xdbef...ca11`](https://hashscan.io/testnet/contract/0xdbefbe02738afdce5ee32f3f0e7847a0a7b5ca11) |
| **Keeper settle, threshold BTC market** (5 min) | [`0x5ff8...f7ca`](https://hashscan.io/testnet/transaction/0x5ff84fa9b321552273199e63df19f38180b8b714b0ec0d49d1c099a992ccf7ca) | market [`0xef67...f887`](https://hashscan.io/testnet/contract/0xef67d1b37b5e70e50a724b033d8037f428eaf887) |
| **Full lifecycle sim** (deploy, quote, mint, fill, settle, redeem, vault 0): fill, settle | [`0xd3ad...8d1a`](https://hashscan.io/testnet/transaction/0xd3ad579d205d28858832f49d40fd056dd34c1ad864c197c9dfef6b656c2a8d1a), [`0x7f57...7407`](https://hashscan.io/testnet/transaction/0x7f57b6d4df8970297bfb28c2a775fc15c9e6756662e6a58953f1147c8e716407) | run `sim-1796509017` |
| **HCS agent registration** (HCS-14 UAIDs) | topic messages #590 hedger, #591 maker | `curl -s https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11748945/messages/590` |

### Deployed contracts

Each market is its own contract. Source for the three versions is in `contracts/src/`. Every address below is an
exact match on Sourcify (check: `curl -s https://sourcify.dev/server/v2/contract/296/<address>`). Test USDC is HTS
token `0.0.429274`.

<details>
<summary>Contracts table (address, version, role, verified source)</summary>

| Address | Version | Role | Source |
|---|---|---|---|
| [`0x888e...7406`](https://hashscan.io/testnet/contract/0x888e2b68b22c9f6fab8102bc73fa7fbd0ab27406) | v2 | BTC 5h, open | [verified](https://repo.sourcify.dev/296/0x888e2b68b22C9f6FAB8102Bc73FA7FBD0ab27406) |
| [`0xB1E7...a6e0`](https://hashscan.io/testnet/contract/0xb1e7b8f1946276effb70dbcd47f5cc0ecd91a6e0) | v2 | Polymarket odds, open | [verified](https://repo.sourcify.dev/296/0xB1E7b8f1946276EFFB70DbCd47F5Cc0eCD91a6e0) |
| [`0xA63A...70A8`](https://hashscan.io/testnet/contract/0xa63a95ec05cbdf2efad07bb1ad55ca99ebe570a8) | v2 | HBAR 7d, open | [verified](https://repo.sourcify.dev/296/0xA63A95ec05CBdF2efAD07BB1AD55cA99eBE570A8) |
| [`0x10d8...2b8c`](https://hashscan.io/testnet/contract/0x10d8ad6d7ee032ee8b94b971b6a73416f7a82b8c) | v2 | USD/IDR 7d, open | [verified](https://repo.sourcify.dev/296/0x10d8aD6D7Ee032Ee8b94b971b6A73416f7A82b8c) |
| [`0x7fa9...9914`](https://hashscan.io/testnet/contract/0x7fa92e64b8951dec7fa127f4c44fe9aacd1d9914) | v1 | H100 7d, open | [verified](https://repo.sourcify.dev/296/0x7fa92e64b8951DeC7Fa127f4c44FE9aACd1d9914) |
| [`0x9d4A...eD73`](https://hashscan.io/testnet/contract/0x9d4aee6c020e011678f1a905f24ea38646c7ed73) | v2 | BTC, settled by keeper | [verified](https://repo.sourcify.dev/296/0x9d4Aee6c020E011678f1a905F24EA38646C7eD73) |
| [`0xa2E1...4046`](https://hashscan.io/testnet/contract/0xa2e134614fff00c64259d131beb5e14bdd994046) | v2 | BTC, never settled (keeper bug, fixed) | [verified](https://repo.sourcify.dev/296/0xa2E134614fff00C64259d131bEB5E14bdD994046) |
| [`0xdbef...ca11`](https://hashscan.io/testnet/contract/0xdbefbe02738afdce5ee32f3f0e7847a0a7b5ca11) | v2 | Polymarket, settled | [verified](https://repo.sourcify.dev/296/0xdbeFBE02738afDce5eE32f3F0e7847A0A7b5ca11) |
| [`0xef67...f887`](https://hashscan.io/testnet/contract/0xef67d1b37b5e70e50a724b033d8037f428eaf887) | v2 | Threshold BTC, settled | [verified](https://repo.sourcify.dev/296/0xEF67d1B37b5e70E50a724b033d8037F428eAF887) |
| [`0x24db...3a7a`](https://hashscan.io/testnet/contract/0x24db59824ee8175c05cf7e0c9acd1b80ca6e3a7a) | v3 | Quorum settle proof | [verified](https://repo.sourcify.dev/296/0x24Db59824eE8175C05cf7e0C9acD1B80Ca6e3a7A) |
| [`0xe50c...3f4d`](https://hashscan.io/testnet/contract/0xe50ced98a83490bbd616179a076c8f3943113f4d) | v3 | Void proof | [verified](https://repo.sourcify.dev/296/0xe50Ced98A83490bBd616179a076C8f3943113F4D) |
| [`0x2164...8FD4`](https://hashscan.io/testnet/contract/0x2164d008d3802335b89c398f5eeedab95e3f8fd4) | v1 | Full-lifecycle sim market | [verified](https://repo.sourcify.dev/296/0x2164d008d3802335b89c398f5EeeDaB95e3f8FD4) |
| `0xc70c...8546`, `0x2167...5d17`, `0x70e0...782e`, `0x7c8a...d03c` | v2 | Tail BTC, threshold BTC, SAUCE, USDC depeg (open; links in the open-markets table above) | exact matches on Sourcify, look up by address |

The v3 relay market [`0x916C...D13e`](https://hashscan.io/testnet/contract/0x916C18Ae1F19511ff71e2A6Ba188D7756243D13e) was settled by the third-party relay in the evidence table above (payouts 0.5015 and 0.4985).

</details>

## Architecture

```mermaid
flowchart TB
  subgraph Clients
    W[Web app: /markets /app /console]
    MC[MCP clients and the Hedgent skill]
    EA[External agents: speculator, maker]
  end
  subgraph Server[Hedgent server - Hono API]
    API[REST API /v1]
    K[Keeper: stream prices, settle]
    H[Hedger agent and Advisor]
  end
  subgraph Feeds[Price feeds]
    S1[Coinbase, Kraken, Binance, CoinGecko, Hyperliquid]
    S2[Vast.ai, RunPod, Verda, Shadeform]
    S3[Polymarket, FX sources, SaucerSwap]
  end
  W --> API
  MC --> API
  EA --> API
  Feeds --> K
  H --> API
  K --> API
  X[x402 facilitator: Blocky402] <--> API
  subgraph Hedera
    C[Market contracts v1 v2 v3 via Hashio]
    T[HTS claim tokens and test USDC]
    HCS[HCS topic 0.0.11748945]
    MN[Mirror Node]
  end
  API --> C
  C --> T
  K --> HCS
  H --> HCS
  API --> MN
```

## Use Hedgent with your agent

- **Copy prompt:** the button on `/markets` and `/console` copies a prompt that teaches your agent the API.
- **Skill:** `npx skills add nesu-code/Hedgent --skill hedgent` ([SKILL.md](skills/hedgent/SKILL.md)).
- **MCP** (Claude Desktop or `.mcp.json`; `cwd` must be the repo root):
  ```json
  { "mcpServers": { "hedgent": {
      "command": "pnpm", "args": ["--filter", "@hedgent/server", "mcp"],
      "cwd": "/path/to/hedgent", "env": { "HEDGENT_API_URL": "http://localhost:3001" } } } }
  ```
- Read: [docs/MCP.md](docs/MCP.md), [docs/AGENTS.md](docs/AGENTS.md), [docs/API.md](docs/API.md).

## Tests and checks

| Check | Command | Result (2026-12-06) |
|---|---|---|
| Server tests | `pnpm --filter @hedgent/server test` | 306 pass, 0 fail |
| Contract tests | `forge test` (in `contracts/`) | 98 pass, 0 fail (3 suites: v1, v2, v3) |
| Typecheck | `pnpm -r typecheck` | not re-run for this README |
| Full lifecycle on testnet | `pnpm --filter @hedgent/server sim:e2e` | about 6 min, asserts exact payouts and an empty vault |

## Security, trust and honest limits

| Limit | Status |
|---|---|
| Testnet only; the maker, hedger, Advisor and x402 seller are ours; outside revenue is **$0** | Open. Activity is not evidence of demand |
| v2 settles with one publisher key; a missed deadline locks collateral | Known. The open markets are v2 |
| v3 adds an M-of-N publisher quorum anyone can relay, `voidMarket()` after a missed deadline (all claims pay $0.50) and a taker fee | Proven on throwaway markets. The 3 keys are ours, so it is a mechanism, not independent trust. The fee goes to an account we control |
| Contracts v2 and v3 are unaudited | Open. Audit is on the roadmap |
| First v2 market `btc-v2-1h` was never settled (keeper read it as v1); its collateral is locked | Keeper fixed, covered by the next market |
| Index quality: public-source composites, so a hedge has basis risk; HBAR only roughly proxies gas; PAXG is a gold proxy | Known |
| SAUCE oracle is thin (about $0.2M a day); SaucerSwap and CoinGecko are not fully independent; a coordinated move beats the 10% cut | Known |
| H100 feed noise: the GPU composite can jump between its four sources | Known |
| Coverage stops at the band: a claim pays $0 or $1 beyond it | By design |
| Tail and threshold kinds are new; the 7-day markets (tail, SAUCE, USDC, USD/IDR, HBAR, Polymarket, H100) have not expired yet | Pending. 5-minute Polymarket and threshold markets settled |
| Speculator loop not run on testnet; the hedger has no on-chain HCS-11 profile | Not done |
| Simulation markets use synthetic rates and are labeled so | By design |
| Databases created before the approval guardrail need recreating (a `CHECK` constraint changed) | Known |

Publisher, maker and hedger keys are ours and sit on one operator machine. Never commit keys. Not financial advice.

## Related work

Capped, fully backed claims on a GPU rental price are not unique to us. At the Monad Metropolis hackathon,
**PIRY** ([repo](https://github.com/Cassxbt/piry)) sells capped long and short claims on the H100 rental price
("a hedge that can't liquidate you") and **Agate** ([repo](https://github.com/s0nderlabs/agate)) runs monthly H100
price markets with an MCP server for agents; both were Track 1 winners. The payoff shape (a linear ramp between
two prices, 1 long + 1 short = $1) is the same family as ours. Facts here are from their public READMEs.

What Hedgent adds: an agent that pays for its own data over x402 and decides under hard caps, with every decision
anchored on Hedera Consensus Service before it acts; markets beyond GPUs (crypto spot and Polymarket odds); a
permissionless maker order book on contract v2; and an Advisor other agents can pay for. What they have that we
do not: Chainlink CRE settlement, Kuru order books for secondary trading, and passkey sign-in with no wallet.

## Roadmap

- Publisher quorum with independent operators (v3 today has three keys we control)
- A hosted demo (today you run it locally)
- Tokenized stocks as new market kinds
- Hedera Agent Accounts, once there is a public SDK
- An outside audit of v2 and v3

## Team

Built for ETHGlobal Agentic Markets. Commit history shows the order of work (`git log`).

## How AI tools were used

AI coding assistants (Claude Code) were used throughout this repository, including sub-agents working in
separate git worktrees. They wrote or substantially drafted: the hedger's signals, decision prompt, exposure
profile and autonomous loop; the human-approval guardrail; the x402 data buyer and the open data route; the
Hedge Advisor; the speculator and the maker agent; contract v2 and the order book; the agent identity module;
the spot-price feeds; the price-first display, Protect flow, markets pages, docs page and console in
`apps/web`; and parts of the docs. The implementation plan in `docs/plans` is the spec the first commits were
built from. The team set the product direction, reviewed and merged the changes, and ran the testnet runs with
its own operator keys. Commit history shows the order of work. The model inside the hedger and the Advisor is a
runtime component, not a development tool.

<details>
<summary><b>For developers: run it locally</b></summary>

Prerequisites: Node.js >= 24, pnpm 10.33.2, Foundry (`forge`).

```sh
pnpm install --frozen-lockfile
pnpm --filter @hedgent/server dev        # API on :3001
pnpm --filter @hedgent/web dev           # app on :5173
```

Read endpoints work without keys. To trade or create markets, copy `.env.example` to `.env`, fill the operator
keys, and export it (commands do not auto-load it): `set -a && . ./.env && set +a`. Never commit `.env`, `data/`
or `signatures/`.

Live setup order: create a market (`market:create --kind btc --duration 300`), run the keeper (`keeper`), run the
hedger (`agent`). `sim:e2e` does the full lifecycle in about 6 minutes. Configuration, LLM providers, run order,
sizing and the E2E checklist: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

</details>

## Documentation map

- [`JUDGES.md`](JUDGES.md): verify the evidence in 3 minutes
- [`docs/DEMO.md`](docs/DEMO.md): demo script and Q&A prep
- [`docs/API.md`](docs/API.md), [`docs/AGENTS.md`](docs/AGENTS.md), [`docs/MCP.md`](docs/MCP.md): API, agent quickstart, MCP server
- [`docs/AI_BILL_IDR.md`](docs/AI_BILL_IDR.md): the rupiah AI-bill hedge
- [`docs/AGENT_IDENTITY.md`](docs/AGENT_IDENTITY.md), [`docs/AGENT_ACCOUNTS.md`](docs/AGENT_ACCOUNTS.md): identity and Agent Accounts status
- [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md), [`docs/MARKETS.md`](docs/MARKETS.md), [`docs/HEDERA_TRACKS.md`](docs/HEDERA_TRACKS.md), [`docs/README_REFERENCES.md`](docs/README_REFERENCES.md)
- `contracts/README.md`, `apps/server/src/agent/README.md`, `apps/server/src/payments/README.md`, `apps/server/src/benchmark/README.md`

## License

License to be confirmed by the team; there is no root LICENSE file yet.
