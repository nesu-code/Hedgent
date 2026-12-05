---
title: Audit gaps, fix plan, and Postgres migration
date: 2026-12-06
type: fix
status: proposed
supersedes-in-part: 2026-12-05-001-feat-hedgent-e2e-plan.md (storage decision "SQLite, no Postgres")
---

# Audit Gaps, Fix Plan, and Postgres Migration

> **Direction correction (2026-12-06):** plan 001 assumed only our own agent would transact ("no wallet-connect UX"). That was wrong. Hedgent is an **open market**: any human (browser wallet) or AI agent (its own key) must be able to trade. Built since then: a market registry (`GET /v1/markets`), maker-signed quotes for any wallet (`POST /v1/quotes`, 2% spread), positions (`GET /v1/positions/:address`), `market:create` with a custom duration, an auto-settling keeper, a `/app` trading UI with wallet connect (buy, mint, redeem, positions), an example external agent, and `docs/API.md`. Our hedger agent remains as the reference participant (`/console`). D9 and D10 are resolved: yes, and injected/MetaMask via viem.

**Goal:** Finish one full, honest testnet cycle (fill → settle → redeem → bill comparison) on the deployed market before it expires. Then close the PRD gaps and move state from SQLite to Postgres without losing the evidence already recorded.

**Audit basis (verified 2026-12-06 ~00:20 WIB, read-only):** Mirror Node + Hashio RPC calls, the local `data/hedgent.sqlite`, `forge test` (28/28 pass), `pnpm --filter @hedgent/server test` (76/76 pass), and 5 live decision-model probes.

> **Hard deadline:** market `0.0.11748975` expires at unix `1796497753` (≈ **02:09 WIB**). The settlement deadline is `1796504953` (≈ **04:09 WIB**). If no settle happens before the deadline, collateral stays locked forever by design. **Phase 0 must finish before any other work, including the Postgres migration.**

---

## 1. Current on-chain and local state

| Item | State |
| --- | --- |
| Market `0xedf6…92a2` / `0.0.11748975` | Deployed and provisioned. `claimsInitialized=true`, `settled=false`, band `80.000000–120.000000`. Admin key is the contract itself, so the "no upgrade path" claim holds. |
| Claims | LONG `0.0.11748977`, SHORT `0.0.11748978`. Vault holds 1.000000 USDC (one minted pair). |
| Maker `0xCE39…7A77` | Holds 1 LONG + 1 SHORT. Allowance to the market is 1 on each side. 17 USDC. |
| Hedger `0.0.11733210` | 0.500000 USDC, allowance 0.5 to the market. Associated with LONG/SHORT. |
| HCS topic `0.0.11748945` | 1 message: an index snapshot (`indexE6 = 100.000000`, **replay** mode). |
| `payments` | 1 inference row, **FULFILLED**, 0.5 USDC, chain-confirmed. |
| `hedge_runs` | 1 row, **REJECTED: "decision provider invalid or unavailable"**. Terminal. |
| `market_actions` | 0 rows. |

---

## 2. Findings

### 🔴 Blockers (Phase 0, before ≈ 02:09 WIB)

| # | Finding | Evidence |
| --- | --- | --- |
| B1 | **The decision model is flaky.** 4 of 5 probes passed; 1 failed with `llm output incomplete or refused`. GLM-5.3-Flash uses ~330 reasoning tokens. | `src/llm/gateway.ts` (`finish_reason !== 'stop'` → throw); `src/agent/decision.ts:87` |
| B2 | **One model failure burns one paid job.** `claimHedgeRun` refuses a `payment_tx` / `job_id` that was already used, and `decideSide` has no retry. The current job can never be hedged. | `src/agent/store.ts:178-180`; `src/cli/market.ts:253-267` |
| B3 | **The hedger cannot fund another attempt.** It has 0.5 USDC. A new inference job costs 0.5 USDC, which leaves 0 for the premium. `maxHedgeUnits` then sizes to 0 and the run is rejected. | `INFERENCE_PRICE_MICROS=500000`; `policy.ts:42` (wallet cap) |
| B4 | **Settlement needs a fresh observation.** It must be published and HCS-anchored inside `[expiry, expiry + 3600s]`, then settled before the deadline. | `src/cli/market.ts` `cmdSettle` window check |

### 🟠 Important (Phase 1–2)

| # | Finding | Evidence |
| --- | --- | --- |
| I1 | **One identity holds three roles.** Account `0.0.11733269` is the inference payee, the HCS operator, and the contract publisher (`HCS_PRIVATE_KEY` == `PUBLISHER_PRIVATE_KEY`). The README asks for separate identities. A reviewer sees "the seller also settles the market." | key fingerprints match; mirror `evm_address` of `0.0.11733269` == `publisher()` |
| I2 | **Rejections without a decision are not anchored to HCS.** A "provider unavailable" reject is weak proof for the PRD's "≥1 guarded HOLD/reject" and cannot be verified on-chain. | `market.ts` `reject()` writes SQLite only |
| I3 | **The inference receipt does not store the model.** The PRD Must asks for "model/token usage". `payments` only has token counts. | `payments` schema |
| I4 | **`/v1/books` is off** (`SNAPSHOT_*` is empty, so it returns 404). P&L is not split into revenue / funding / input spend / fees / trading as the Profitable track requires. | `payments/snapshots.ts:160-224` |
| I5 | **The series is in `replay` mode.** The bill comparison will be labeled "not realized cost movement". That label is honest, but it makes a weaker Smartest demo. | manifest `mode: 'replay'` |
| I6 | **The observation window is enforced only in the CLI.** The contract accepts any `observedAt` in `[expiry, now]` up to the deadline, so the publisher must be trusted. Disclose this. | `HedgentMarket.sol:289`; `observationWindowSeconds` is only read in `cmdSettle` |
| I7 | **No exit path after the deadline** (for example, burning 1 LONG + 1 SHORT to get 1 USDC back). This is documented as intended, but it reads as lost funds. | `HedgentMarket.sol:16-18` |
| I8 | **There is no public quote record.** Quotes exist only as a `quotes.json` file passed to the CLI. Reviewers cannot see market terms. | `cli/quote.ts`, `cli/market.ts` |

### 🟡 Hygiene

| # | Finding |
| --- | --- |
| H1 | ~1,700 lines of web work (React landing, console, charts) and the `config.ts` `:memory:` fix are uncommitted. ETHGlobal reviews commit history. |
| H2 | The comments in `.env.example` were removed in the working tree. Restore them from git. |
| H3 | Stray files `apps/server/:memory:`, `-shm`, `-wal` were left by the old `path.resolve(':memory:')` bug. Delete them and keep them out of commits. |
| H4 | Main bundle is 742 kB. Lazy-load `lightweight-charts` on `/app`. |
| H5 | `INFERENCE_PRICE_MICROS` is $0.50, while the PRD's business hypothesis is $0.03. With `HEDGE_RISK_BPS=10000`, the hedge is sized to the full bill. |

---

## 3. Fix plan

### Phase 0 — finish the cycle on the live market (now → 04:09 WIB)

> **Progress (2026-12-06 ~00:45 WIB):** 0.1 ✅ maker→hedger 2 USDC (`0xae9c61fe…dc87`), hedger approve 2 USDC (`0x45a2052a…be99`). 0.2 ✅ `decideSide` retries 3x (+2 tests, 78/78 pass, 8/8 live probes). 0.3 ✅ job `81c4e61d-3cd3-4274-b3f8-53a7d06b4b36` FULFILLED (0.5 USDC, 28 in / 603 out tokens). 0.4 ✅ **FILLED** — model chose LONG, decision anchored HCS #2, fill `0xbac5ed97…0a15`, 1 unit @ 0.50. **Remaining: 0.5–0.7 (after 02:09 WIB).**
>
> ⚠️ This series (`e2e-fixture-1796497753`) is a **synthetic fixture**: the SKUs are labeled "synthetic test fixture" and the GPU source is the repo itself. It proves the mechanism, not real cost movement. The demo video must say so. The next series should use real operator-recorded rates (D3).

Order matters. Every on-chain step is run by the operator. The agent never signs.

| Step | Who | Action | Done when |
| --- | --- | --- | --- |
| 0.1 | **You** | Top up the hedger `0.0.11733210` with test USDC. Target: ≥ 0.5 (new inference job) + the quote premium. Then raise its allowance to the market to match. | `balanceOf(hedger) ≥ 0.5 + premium` |
| 0.2 | Agent | Add a bounded retry to `decideSide`: up to 3 attempts, only on provider/parse errors, never after HCS or chain I/O. Add a test with a fetcher that fails once and then succeeds. | test passes; 10/10 live probes produce a valid decision |
| 0.3 | **You** | `pay:inference <new-uuid>`, which spends 0.5 USDC. | payment row FULFILLED |
| 0.4 | **You** | `quote` the LONG (and SHORT if inventory allows), then run `market hedge <series> <jobId> quotes.json` **before 02:09 WIB**. | `hedge_runs.state = FILLED`, decision HCS-anchored |
| 0.5 | **You** | After 02:09: `publish:index` with an observation whose `observedAt` falls in `[02:09, 03:09]`. | snapshot anchored |
| 0.6 | **You** | `market settle <series> <evidenceHash>`, then `reconcile-action settle:<series>`, before **04:09 WIB**. | `settled=true`, action CONFIRMED |
| 0.7 | **You** | `market redeem <jobId>`, then `reconcile-action redeem:<jobId>`. | `/v1/proof/:series` shows `billComparisonMicros` |

If step 0.4 misses expiry: let the market expire. **Still settle it (0.5–0.6)** so that the maker's pair collateral is released. Then deploy a new series and repeat.

### Phase 1 — evidence quality (after Phase 0)

1. **I2:** anchor guarded rejections that already have a model decision to HCS (`outcome: 'rejected'`, with the guard name). Provider failures stay local, but they get labeled as `provider_unavailable` in `/v1/proof`.
2. **I3:** add a `model` column to `payments`, write it in `payments/inference.ts`, and expose it in `/v1/proof` and the console.
3. **I1:** split identities. Use a new publisher account plus a separate HCS operator, or at minimum disclose the shared role in the README and the video. (Needs your decision: D2.)
4. **I6/I7:** add a "Trust & failure modes" section to the README: a single publisher, a window enforced off-chain, and collateral locked after the deadline.
5. **H1–H3:** restore `.env.example`, delete the `:memory:*` artifacts, and commit the web and console work in small commits.

### Phase 2 — Postgres migration

**Why it is not trivial:** every DB access is synchronous `node:sqlite` (`DatabaseSync`). That covers 10 source files, 44 `prepare()` call sites, and 16 transaction or lock sites. Two safety invariants depend on that synchronicity:

- `inWriteTransaction` — `BEGIN IMMEDIATE`; "no awaits inside `action`, ever" (`state/db.ts:47`).
- `withBudgetLock` and `claimHedgeRun` — exactly one active run and one active market action globally, with budget computed and reserved atomically.

Postgres clients are async, so these invariants must be rebuilt explicitly. They cannot be translated line by line.

**Design:**

| Concern | SQLite today | Postgres |
| --- | --- | --- |
| Driver | `node:sqlite` | `pg` (node-postgres) `Pool`; one `DATABASE_URL` |
| Write tx | `BEGIN IMMEDIATE` (whole-DB writer lock) | `withTx(async (c) => …)`: `BEGIN ISOLATION LEVEL SERIALIZABLE`, retry on `40001` (bounded, 3x) |
| Global single-active invariants (budget, claim, market action) | implicit in the writer lock | `SELECT pg_advisory_xact_lock(<const>)` as the first statement of those transactions |
| Micros (`INTEGER`) | JS `number \| bigint` | `BIGINT`; parse with `BigInt()` (pg returns int8 as a string). Never use `Number`. |
| `STRICT` + `CHECK` | yes | same `CHECK` constraints; `TEXT` / `BIGINT` / `INTEGER` |
| Schema | `CREATE TABLE IF NOT EXISTS` at boot | versioned SQL migrations in `apps/server/migrations/` (`001_init.sql`), applied by `pnpm db:migrate` |
| Tests | `openState(':memory:')` | Needs your decision (D4) |

**Steps:**

1. Add `pg` (a version published ≥ 7 days ago) and `@types/pg`. Add `DATABASE_URL` to the config. Drop `HEDGENT_DB_PATH`.
2. `migrations/001_init.sql`: the 5 tables (`payments`, `benchmark_manifests`, `benchmark_snapshots`, `hedge_runs`, `market_actions`) with the same constraints, plus the new `payments.model` column (I3).
3. Rewrite `state/db.ts` to export `pool`, `withTx`, and `withGlobalLock`. Convert the store modules (`state`, `benchmark/store`, `agent/store`) to async. Keep the "no network I/O inside a transaction" rule as a documented invariant.
4. Convert the routes (`benchmark/routes`, `proof-routes`, `payments/inference`, `payments/snapshots`) and the CLIs (`market`, `publish-index`, `pay-inference`, `quote`) to `await`.
5. Port the 4 DB test files. Add concurrency tests: two `claimHedgeRun` calls racing → exactly one wins; two budget reservations racing → total ≤ budget.
6. **Data migration:** a `pnpm db:import-sqlite <path>` script that copies every row from `data/hedgent.sqlite` in one transaction. It verifies row counts and recomputes evidence hashes from `canonicalSnapshot` before committing. **Run it only after Phase 0 is complete**, so that no CLI writes to SQLite while the import runs.
7. Local Postgres: `postgresql@18` (Homebrew) and Docker are both installed. Add `docker-compose.yml` for reproducibility and document both options in the README.
8. Verify: typecheck, tests, the import is idempotent, and `/v1/index`, `/v1/proof/:series`, and `/v1/books` return byte-identical JSON before and after the import.

### Phase 2b — participants trade from their own wallet (no user keys on the server)

The PRD Must "as a participant, I can lock 1 test USDC for one LONG and one SHORT HTS claim" needs a browser-wallet path. The rule: **user keys never reach the backend.** Users sign in their wallet. The server only holds the keys of the protocol's own agents (hedger, maker, publisher, HCS operator). Those agents are the product, not users.

Verified: no public route reads a private key today. Keys are only read by `cli/*`, `chain/hcs.ts`, and `chain/market.ts`, which are operator-only.

| Flow | User signs (in wallet) | Server role |
| --- | --- | --- |
| Connect | `wallet_addEthereumChain` for Hedera testnet (296, Hashio RPC) | — |
| Associate claims (if the account has no auto-association slots) | HTS `associateToken` via precompile `0x167` | Read the account's `max_automatic_token_associations` from the mirror and tell the user whether association is needed |
| Mint pair | `USDC.approve(market, units·1e6)` → `market.mintPair(units)` | — |
| Buy one side | `USDC.approve(market, total)` → `market.fill(quote, sig, units, maxTotal)` | `POST /v1/quotes` returns an EIP-712 quote signed by the maker, bound to `taker = user address`, valid for a short time, unique nonce, within inventory caps |
| Redeem | `market.redeem(side, units)` | — |
| Track | — | Read-only `GET /v1/positions/:address`, built from mirror events (`PairMinted`, `TradeFilled`, `Redeemed`) |

Work items:

1. Web: `viem` + an injected wallet (MetaMask works on Hedera via JSON-RPC). HashPack via Hedera WalletConnect is optional. Pages: connect, association check, mint pair, buy LONG/SHORT, redeem, positions. Every tx gets a HashScan link and explicit pending/confirmed/failed states.
2. Server: `POST /v1/quotes` (maker signs). It needs a `quotes` table (also covers I8), a per-address rate limit, a per-series inventory cap, and `validUntil ≤ 60s`. This is a **public signing endpoint**, which plan 001 ruled out, so it requires decision D9.
3. Labels stay honest: testnet only, fully collateralized, no leverage, and the band / settlement trust model shown before signing.

### Phase 3 — PRD completeness (optional, time permitting)

- **I4:** `/v1/books` with separate `revenue`, `funding`, `inputSpend`, `hbarFees`, `tradingPnl` sections; enable `SNAPSHOT_*` once an external buyer exists.
- **I8:** a `quotes` table plus read-only `GET /v1/quotes/:series` (signed terms, status open/filled/expired/cancelled). Show it as a quote tape in the console. No order book (PRD Won't).
- `GET /v1/series` and multi-series support (needed for non-inference use cases later).
- A buyer CLI that uses the `signChallenge` seam in `x402.ts`.
- Optional contract v2: `refundPair()` after the deadline, and the observation window enforced on-chain. **Requires redeploying a new market.**

---

## 4. Needs your action or decision

### Actions (only you can do these: keys, funds, signing)

| ID | When | Action |
| --- | --- | --- |
| A1 | **Now** | ~~Top up the hedger~~ **Done 2026-12-06:** the maker sent 2 USDC to the hedger (tx `0xae9c61fe…dc87`, hedger now holds 2.5 USDC). **Still open:** raise the hedger's USDC allowance to the market to ≥ the quote premium (currently 0.5). |
| A2 | Before 02:09 WIB | Run `pay:inference`, `quote`, `market hedge` (Phase 0.3–0.4). The agent can prepare the exact commands; you run them on your operator machine. |
| A3 | 02:09–03:09 WIB | Run `publish:index` with an in-window observation (0.5). |
| A4 | Before 04:09 WIB | Run `settle` → `reconcile-action` → `redeem` → `reconcile-action` (0.6–0.7). |
| A5 | Anytime | Rotate the TokenRouter API key and the private keys that appeared in plaintext in the IDE / this session. `.env` is gitignored and was never committed, but these keys were displayed. |
| A6 | Before Phase 2 | Provide a `DATABASE_URL`, or let the agent run local Postgres (D5). |

### Decisions

| ID | Question | Options (recommendation first) |
| --- | --- | --- |
| D1 | Postgres timing | **(a) After Phase 0 completes** — no schema change during a live cycle. (b) Now — this risks missing expiry. |
| D2 | Shared publisher / HCS / payee identity (I1) | **(a) Disclose now, split on the next series.** (b) Split now (new account + redeploy). |
| D3 | Next series mode | **(a) `live`** (operator-recorded current reading) for a stronger Smartest demo. (b) Stay `replay`. |
| D4 | Postgres in tests | **(a) `@electric-sql/pglite`** (in-process Postgres, no service needed for CI). (b) A real Postgres via Docker/testcontainers. |
| D5 | Local Postgres | **(a) `docker-compose.yml`** (reproducible). (b) Homebrew `postgresql@18`. |
| D6 | Inference price | (a) Keep $0.50 for the demo. (b) Drop to the PRD's $0.03 hypothesis on the next series. That also makes hedge sizing smaller. |
| D7 | Contract v2 (`refundPair`, on-chain window) | (a) Skip for the hackathon and disclose instead. (b) Build it on the next series redeploy. |
| D9 | Public maker-quote signing endpoint (Phase 2b) | **(a) Yes, with a rate limit, an inventory cap, and short expiry.** Without it, users can only mint pairs, not buy a single side. (b) No: users only mint pairs and redeem. |
| D10 | User wallet | **(a) MetaMask/injected via viem** (fastest). (b) Add HashPack via Hedera WalletConnect too. |
| D8 | Profitable track (I4) | (a) Pursue it: needs an external buyer, so start Discord outreach now. (b) Drop it; submit Smartest + finalist only. |
