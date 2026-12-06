# For judges: verify Hedgent in 3 minutes

**Fastest path: open the live site, no wallet needed: https://usehedgent.pages.dev/try** (guided, 2 minutes). Everything below is for checking the proof on Hedera.

Hedgent lets a person or an AI agent protect itself from a price move. You pay a small amount up front, you
cannot be liquidated, and every claim is backed by USDC. An agent can do it on its own: it buys data over x402,
a model chooses a side or HOLD, code sizes the order inside hard caps, and the decision is anchored on Hedera
before anything is sent. Everything below ran on **Hedera testnet with test tokens**.

## 1. Check the evidence on Hedera (no setup, public links)

| What | Where |
|---|---|
| The agent's decisions (HOLD, HOLD, then SHORT) are anchored before it acts | HCS topic [`0.0.11748945`](https://hashscan.io/testnet/topic/0.0.11748945) |
| The order the agent then filled | [`0x7b1f…6691`](https://hashscan.io/testnet/transaction/0x7b1f0f65c49cf4bee6d98327bdd00f0de9359043dcd503b75abbabc0dbd26691) |
| The agent paid $0.01 over x402 for the price data | [`0.0.7162784-1796512792-945889797`](https://hashscan.io/testnet/transaction/0.0.7162784-1796512792-945889797) |
| A different wallet bought from a second, independent maker (contract v2) | [`0x24ca…0e05`](https://hashscan.io/testnet/transaction/0x24caee476cdbfbe35ed0eab32e884e62aa821b71c7a1c4e0f99d9a0040280e05) |
| The keeper settled a v2 market after expiry | [`0x07c8…8d38`](https://hashscan.io/testnet/transaction/0x07c84eea88cdf4d9f1155c28dfde36716d182e0cc5172fca9e9470099ea38d78) |
| The hedger and the maker are registered as agents (HCS-14 UAIDs match the HOL SDK; the hedger is also an HCS-10 agent in the HOL registry broker, not on-chain registry) | topic messages #590 (hedger) and #591 (maker): `curl -s https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11748945/messages/590`; older #467/#468 used a non-matching format. Details: `docs/AGENT_IDENTITY.md` |
| **v3 quorum:** a market settled by 2 of 3 publisher signatures, relayed by a different account | settle [`0x5e46…fc62`](https://hashscan.io/testnet/transaction/0x5e46ab36040ab95ee75dc4c1745cb0df626533d873ee06f48b4e7f089984fc62), market [`0x24db…3a7a`](https://hashscan.io/testnet/contract/0x24db59824ee8175c05cf7e0c9acd1b80ca6e3a7a) |
| **v3 permissionless relay:** a brand-new account that is not a publisher and not the keeper settled a v3 market with two publisher signatures via `pnpm relay`  | settle [`0xc483…7f7c`](https://hashscan.io/testnet/transaction/0xc4830aa8dafede31bfa3c6efde76869de220144eb2a5efc3bfe93f332d137f7c) sent by account `0.0.11761105`, market [`0x916C…D13e`](https://hashscan.io/testnet/contract/0x916C18Ae1F19511ff71e2A6Ba188D7756243D13e) |
| **v3 recovery:** a market nobody settled was voided after its deadline; both sides redeemed at $0.50, vault ended at 0 | void [`0x252a…2c6f`](https://hashscan.io/testnet/transaction/0x252a0fa7f0404cc9bd8a356248c43e7e4b747dc414b65e9b768f1ce76b0b2c6f), market [`0xe50c…3f4d`](https://hashscan.io/testnet/contract/0xe50ced98a83490bbd616179a076c8f3943113f4d) |
| **v3 protocol fee:** a fill paid 2,500 on top of a 500,000 quote | [`0x1a54…80b6`](https://hashscan.io/testnet/transaction/0x1a547c8c65d9d0b102213bfd3ef8c1dbe4e3cd0aae59111f11b79b6d0cdb80b6) |
| **Fully autonomous run from the public demo page (/try):** the agent paid for data over x402, decided Up (HCS message 1350), and filled the order with no human step | fill [`0x48a0…2bab`](https://hashscan.io/testnet/transaction/0x48a05fa99dc46e86a11ecb700fe999ee500f36836b30e28232ae755ef5d92bab) |
| **Run from the public demo page with approval switched on (/try):** the agent paid for data, decided Up, parked the order, a person approved, it filled | fill [`0xe7a3…21c9f`](https://hashscan.io/testnet/transaction/0xe7a36fcdb55da912fb2ad406e6cdb2916ff45501c3de635fa2f8e3e8a3c21c9f); the decision is HCS message 1121 |
| **Human approval:** an order above the cap was parked, approved by a person, then filled | fill [`0xe994…dfa7`](https://hashscan.io/testnet/transaction/0xe994ada2f91d83be4043a51f39634999277e9663dcb0129d9af62d0609a0dfa7); the parked decision is anchored on HCS (sequence 745) |
| **Settlement of the new market kinds** (5-minute markets, settled by the keeper after expiry): a Polymarket odds market and a threshold (binary-style) BTC market | Polymarket [`0xdbef…ca11`](https://hashscan.io/testnet/contract/0xdbefbe02738afdce5ee32f3f0e7847a0a7b5ca11), settle [`0x8ac2…99b6`](https://hashscan.io/testnet/transaction/0x8ac2543395cc35ac4d7bfec5045c5c9c26b4b69444fc95cad04fa1edd03b99b6); threshold [`0xef67…f887`](https://hashscan.io/testnet/contract/0xef67d1b37b5e70e50a724b033d8037f428eaf887), settle [`0x5ff8…f7ca`](https://hashscan.io/testnet/transaction/0x5ff84fa9b321552273199e63df19f38180b8b714b0ec0d49d1c099a992ccf7ca) |
| A full lifecycle (deploy, quote, mint, fill, settle, redeem, vault ends at 0) | [README, Evidence](README.md#evidence-on-hedera-testnet) |

Read the last three anchored decisions yourself (public mirror node, no key):

```
curl -s "https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11748945/messages?limit=3&order=desc"
```

The message body is base64; decode it to see the decision record.

## 2. Open markets right now (created for this submission)

| Market | Contract |
|---|---|
| BTC/USD, 5 hours | [`0x888e…7406`](https://hashscan.io/testnet/contract/0x888e2b68b22c9f6fab8102bc73fa7fbd0ab27406) |
| BTC long shot (about 20x best case), 7 days | [`0xc70c…8546`](https://hashscan.io/testnet/contract/0xc70cc9ea07eb902e30e3c1def6503bd2085a8546) |
| BTC above $44,600 at expiry (Yes/No), 7 days | [`0x2167…5d17`](https://hashscan.io/testnet/contract/0x2167d4b9098b50e59b477b174d43c57086f85d17) |
| SAUCE/USD (SaucerSwap token), 7 days | [`0x70e0…782e`](https://hashscan.io/testnet/contract/0x70e0dcd8bef5971b53516f88a840becb7b34782e) |
| USDC depeg shield (band 95 to 100.3), 7 days | [`0x7c8a…d03c`](https://hashscan.io/testnet/contract/0x7c8a8a25737c19e5f8b8b725f1cc667c0f2ed03c) |
| **USD/IDR (the rupiah), band about Rp 17,500 to 20,400, 7 days** | [`0x10d8…2b8c`](https://hashscan.io/testnet/contract/0x10d8ad6d7ee032ee8b94b971b6a73416f7a82b8c) |
| H100 GPU rental price, 7 days | [`0x7fa9…9914`](https://hashscan.io/testnet/contract/0x7fa92e64b8951dec7fa127f4c44fe9aacd1d9914) |
| Polymarket odds (H100 price above $2.90 in Jan 2027), 7 days | [`0xB1E7…a6e0`](https://hashscan.io/testnet/contract/0xb1e7b8f1946276effb70dbcd47f5cc0ecd91a6e0) |
| HBAR/USD, 7 days | [`0xA63A…70A8`](https://hashscan.io/testnet/contract/0xa63a95ec05cbdf2efad07bb1ad55ca99ebe570a8) |

## Verified source

Every market contract below is verified on Sourcify with an **exact match** (creation and runtime bytecode), so
HashScan shows the source. Check one: `curl -s https://sourcify.dev/server/v2/contract/296/0x888e2b68b22C9f6FAB8102Bc73FA7FBD0ab27406`

| Market | Version | Verified source |
|---|---|---|
| BTC 5h (`btc-v2-demo3`) | v2 | [`0x888e…7406`](https://repo.sourcify.dev/296/0x888e2b68b22C9f6FAB8102Bc73FA7FBD0ab27406) |
| Polymarket odds (`pm-h100-jan27`) | v2 | [`0xB1E7…a6e0`](https://repo.sourcify.dev/296/0xB1E7b8f1946276EFFB70DbCd47F5Cc0eCD91a6e0) |
| HBAR 7d (`hbar-v2-7d`) | v2 | [`0xA63A…70A8`](https://repo.sourcify.dev/296/0xA63A95ec05CBdF2efAD07BB1AD55cA99eBE570A8) |
| BTC settled by the keeper (`btc-v2-s4`, no longer listed in the app) | v2 | [`0x9d4A…eD73`](https://repo.sourcify.dev/296/0x9d4Aee6c020E011678f1a905F24EA38646C7eD73) |
| BTC, never settled (keeper bug, `btc-v2-1h`, no longer listed in the app) | v2 | [`0xa2E1…4046`](https://repo.sourcify.dev/296/0xa2E134614fff00C64259d131bEB5E14bdD994046) |
| H100 7d (`h100-7d`) | v1 | [`0x7fa9…9914`](https://repo.sourcify.dev/296/0x7fa92e64b8951DeC7Fa127f4c44FE9aACd1d9914) |
| USD/IDR | v2 | [`0x10d8…2b8c`](https://repo.sourcify.dev/296/0x10d8aD6D7Ee032Ee8b94b971b6A73416f7A82b8c) |
| USDC depeg, tail BTC, threshold BTC, SAUCE | v2 | exact matches on Sourcify (same source as above; look them up by address) |
| Polymarket and threshold settle-proof markets | v2 | [`0xdbef…ca11`](https://repo.sourcify.dev/296/0xdbeFBE02738afDce5eE32f3F0e7847A0A7b5ca11), [`0xef67…f887`](https://repo.sourcify.dev/296/0xEF67d1B37b5e70E50a724b033d8037F428eAF887) |
| v3 market settled by a 2-of-3 quorum | v3 | [`0x24db…3a7a`](https://repo.sourcify.dev/296/0x24Db59824eE8175C05cf7e0C9acD1B80Ca6e3a7A) |
| v3 market voided after its deadline | v3 | [`0xe50c…3f4d`](https://repo.sourcify.dev/296/0xe50Ced98A83490bBd616179a076C8f3943113F4D) |
| Full-lifecycle simulation market | v1 | [`0x2164…8FD4`](https://repo.sourcify.dev/296/0x2164d008d3802335b89c398f5EeeDaB95e3f8FD4) |

Unfinished deployments from failed attempts (no collateral, not listed in the app) are not verified.

## 3. Run it yourself (about 3 minutes)

See [Run locally](README.md#quickstart-run-locally). Then:

| Open | You see |
|---|---|
| `/markets` | Four open markets as questions with the real price and an estimate for each side |
| Click **Up** or **Down** | The trade screen with the real price chart and a short Protect panel (best case, worst case, break-even) |
| `/console` | The agent's Runway, every decision with its reason, the guardrail result and links to Hedera |
| `curl localhost:3001/v1/markets` | The same data as JSON |
| `curl localhost:3001/v1/runway` | The agent's exposure and coverage |
| [`docs/MCP.md`](docs/MCP.md) | An MCP server (8 read-only tools) so Claude Desktop or any agent can read markets, the agent's decisions and get a signed quote. It holds no keys |

Tests: `pnpm --filter @hedgent/server test` (294 pass) and `forge test` in `contracts/` (98 pass).

## 4. What is real and what is not

- **Real on testnet:** the autonomous hedger loop, HCS anchoring, x402 data purchases, the Advisor, two maker
  models (house and a permissionless order book on v2), keeper settlement of a v2 market, four live markets.
- **Not proven:** demand. The market and the maker are our own accounts and outside revenue is **$0**
  (`GET /v1/books` separates our own purchases from outside ones). Contract v3 (quorum, void, fee) is
  proven on two throwaway markets, but its three publisher keys are ours, so the quorum is a mechanism and
  not yet independent trust.
- **Weak points we know:** the open markets still use v2 (one publisher); v2 and v3 are unaudited;
  our first v2 market was never settled because of a keeper bug (fixed), so its collateral is locked.
- **Not run on testnet yet:** the speculator loop.
- **Related work:** PIRY and Agate (Monad Metropolis) use the same capped-claim design on the H100 price; see
  [Related work](README.md#related-work).

Full list: [Security, trust and honest limits](README.md#security-trust-and-honest-limits).
