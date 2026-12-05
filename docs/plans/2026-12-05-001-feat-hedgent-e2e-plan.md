---
title: Hedgent end-to-end implementation plan
date: 2026-12-05
type: feat
status: proposed
---

# Hedgent End-to-End Implementation Plan

**Goal:** Prove that an AI agent can size a hedge from verified inference spend, choose a side, execute it on Hedera testnet, and show what it cost after redemption.

**Architecture:** One Node service serves the read-only dashboard and proof API. A private CLI runs the hedger and publisher; a Solidity market owns collateral and settles one fixed-expiry series. Build the funded path before adding a paid service or another market.

**Tech stack:** React + Vite, Hono on Node.js 24 LTS, TypeScript/pnpm, SQLite, Solidity + Foundry, viem, Hiero SDK, x402 v2 with Blocky402.

**Requirements:** [PRD](../../../hedgent-landing/resources/hedgent-prd.md), [technical spec](../../../hedgent-landing/resources/hedgent-spec.md), [submission plan](../../../hedgent-landing/resources/hedgent-win-plan.md). The product clarification supersedes the spec's agent sizing language: **the system calculates quantity; the model only returns `LONG`, `SHORT`, or `HOLD`.**

---

## Scope and stack decisions

| Layer | Recommendation | Tradeoff |
| --- | --- | --- |
| Web | React + Vite SPA with React Router v7 Declarative Mode for dashboard, proof, and books routes. Hono serves the build on the same origin, with a page-only SPA fallback after API routes. | React Router Framework Mode and TanStack Start can both support SPAs, but their extra framework features don't help this read-only UI backed by Hono. No runtime SSR or second web server. |
| API and jobs | Hono with `@hono/node-server`; same codebase for a private CLI, plus a persistent SQLite file. Use a single deployment instance with a persistent volume. | Use SQLite for receipt uniqueness and execution state, not as the settlement source of truth. No Postgres, queue, separate worker service, or public signing endpoint. |
| Chain | Solidity 0.8.x + Foundry; use OpenZeppelin for EIP-712, safe ERC-20 transfers and reentrancy protection. Use viem for EVM and the Hiero SDK for native Hedera/HCS. | Forge is for reproducible tests and deployment; Remix IDE can help with a spike, not replace the build. Test native HTS behavior on Hedera testnet, not just against local mocks. Pin tool versions after the spike. |
| Payments and AI | x402 v2 `exact` over `hedera:testnet`, Blocky402 `cryptoTransfer`, Circle test USDC `0.0.429274` (six decimals); direct provider SDK with a structured enum response. | A bounded job can have a fixed upfront x402 price and still report actual input/output token usage. Distinguish this price and payment from any builder-funded upstream provider bill. Avoid generic model tool orchestration. |

Proposed layout: `apps/web/`, `apps/server/` (API, CLI, SQLite), `packages/shared/` (types and schemas), `contracts/` (Foundry), and `docs/evidence/` (public sanitized demo evidence). Start from new project code; do not copy the landing or InferHedge source, designs, or assets if they predate kickoff. Disclose public dependencies and AI assistance. No mainnet, AMM/order book, wallet-connect UX, autonomous maker, cross-chain integration, identity registry, or keeper in the core path.

---

## End-to-end design

```mermaid
flowchart LR
    Rates["Public LLM and GPU rates"] --> Publisher
    Publisher -->|"commit evidence hash and publish observation"| HCS
    Hedger -->|"pay for metered job"| Invoice["x402 endpoint + facilitator"]
    Invoice -->|"confirmed receipt and usage"| Policy["Deterministic policy"]
    Model["AI: LONG / SHORT / HOLD only"] --> Policy
    Publisher --> Policy
    Policy -->|"valid sized quote; no model calldata"| Market["Hedera EVM market + HTS claims"]
    Policy -->|"decision and outcome"| HCS
    Publisher -->|"one authorized settlement after expiry"| Market
    HCS --> Proof["Proof API and dashboard"]
    Market -->|"receipt, settlement and redemption"| Proof
    Invoice -->|"sanitized payment metadata"| Proof
```

- **Market:** One fixed-expiry series; mint one zero-decimal HTS LONG and one SHORT per 1,000,000 USDC base units deposited. The vault is the claims treasury and sole supply authority. A disclosed, separately funded team counterparty signs capped, one-fill EIP-712 quotes; this is not a maker agent or independent revenue. Keep the exact-quantity quote interface from the spec: pre-sign a tiny whole-unit lot ladder at a consistent per-side price, at least for LONG. The hedger chooses the largest capped lot supported by a valid signed quote for the chosen side; missing inventory or a SHORT quote means no fill, not a LONG substitution. Use a shared nonce for alternative lots in the same quote batch so only one can fill. Bind chain, market, side, quantity, price, nonce, expiry and the authorized taker in the signed data; the taker binding is an intentional addition to the draft ABI so observer accounts cannot consume a demo quote. Check HTS response codes and commit both transfer legs atomically.
- **Benchmark:** Freeze a manifest with exact model/SKU, token mix, H100 quote scope, baselines, band and timing. Start with the spec's 60% LLM / 40% GPU normalized legs and integer six-decimal index; don't average incompatible raw units or feed the agent invoice into the index. Hash canonical snapshot bytes; publish the HCS sequence and tie the same evidence hash to settlement. Run live or openly labeled replay per series; retain original source observation time in replay. HCS proves what was published, not that the publisher's price is true.
- **Hedge policy:** Use a verified receipt's actual paid USDC amount as the sizing basis for one demo workload. Cap `floor(min(paid × configured risk fraction, per-order spend cap, remaining hedge budget) / quote unit price)` by the per-order quantity cap and available lot/inventory. Use integer math throughout. Calculate the allowable lot for each side before asking the model; recheck receipt, quote, source freshness, limits and balance against current state before signing. The model cannot size, sign, choose a venue, or return arbitrary calls.
- **Execution:** Reserve a unique `(series, inference payment tx)` before trading, persist the state between payment and fill, and recheck aggregate spend under the same SQLite write lock used to reserve it. Record `HOLD` or a guarded rejection without trading; record `SUBMITTED` until confirmation. Persist the signed transaction hash and sender nonce before broadcast. On timeout or restart, resolve that submission against the receipt and fill event before releasing any reservation or allowing another attempt. If the original outcome is unknown, stop, don't send a second transaction. A manual CLI trigger starts a run; it doesn't choose the side or approve its fill.
- **Settlement and proof:** Freeze expiry, qualifying observation window, publisher and submission deadline on the market. Settle once with an authorized, timely evidence hash; clamp LONG payout within `0..1_000_000` and assign the remainder to SHORT. Burn claims and transfer payout atomically; zero payouts still burn. Do not add an ad hoc admin withdrawal. For the core testnet build, disclose that funds can remain locked if the publisher misses settlement; a tested precommitted midpoint fallback is follow-up work, not assumed. Compare `bill` with `bill + hedge entry + USDC fees - redemption`; list HBAR fees separately. Replay isn't evidence that the user's actual bill rose, and index exposure isn't an exact cost lock.
- **Public surface:** `/` shows receipt, index legs, model side and guarded outcome, fill, and final bill comparison. `/proof/:seriesId` links immutable evidence, HCS topic/sequence, and HashScan for payment, market lifecycle and redemption. `GET /v1/index` and `GET /v1/proof/:seriesId` expose those reads; `GET /healthz` is operational only. Public routes have no signing privileges, secrets, raw prompts, or private usage payloads. The buyer pilot adds the read-only books page at `/books` and the separate paid snapshot route; neither exposes the hedger or publisher signer.

---

## Implementation Units

### U1. Prove the two integration risks first (H0 to H4)

**Owners:** Contracts + payments, in parallel. Integration funds distinct testnet accounts and captures evidence; UI can build a clearly labeled fixture while these run.

- [ ] Prove native HTS on testnet: vault treasury and supply key, token association, USDC allowance/deposit, one claim mint/transfer/burn, and USDC return. Confirm contract/IDs and the actual balances; a local ERC-20 mock does not pass.
- [ ] Prove paid inference end to end: allowlisted 402 terms, confirmed test USDC debit to a service account, completed inference with real input/output usage, and a correlation ID that joins fulfillment to the payment. If a team-operated wrapper is needed, run a real bounded provider job and disclose who pays the upstream bill. Bind each priced request to one job ID; retry delivery using that ID and the same payment. Prove a replay does not trigger a second debit or provider job. On an ambiguous payment or provider result, reconcile or stop rather than starting another run.
- [ ] At the checkpoint, fall back from an unavailable external inference endpoint to the disclosed team-operated wrapper. If the rail still fails, preserve the real Hedera fill path and label any native-transfer fallback or cost estimate separately. No x402 proof means no claim that the full product loop or verified x402 sizing was demonstrated. If HTS authority fails, try dedicated token provisioning with vault-only authority; cut optional scope before weakening collateral safeguards.

### U2. Show a reproducible benchmark and proof page (H2 to H9; parallel with U3)

**Owner:** Index/HCS with UI. **Depends on:** agreed manifest and evidence schema, not a deployed market.

- [ ] Capture comparable LLM and GPU rates under the frozen manifest; persist source URL, unit, SKU, time and retrieval status. Publish a snapshot hash and HCS observation; expose the public proof API and page from the same evidence.
- [ ] Prove that re-encoding identical evidence produces the same hash, a changed observation changes it, and stale or missing legs can't be published as valid. Model a price replay only with declared source time and replay mode; mark confirmed records that are still waiting for Mirror Node indexing.

### U3. Complete one funded market lifecycle (H4 to H12)

**Owner:** Contracts. **Depends on:** HTS spike; share ABI, units and quote domain with agent/UI early.

- [ ] Ship mint pair, bounded signed fill, nonce cancellation, authorized settlement, and burn/redeem. Seed a disclosed counterparty with a matched pair inventory and prepare the needed quote lots; no automated maker is required.
- [ ] Test exact pair conservation below, inside and above the price band; early/late/second or unauthorized settlement; expired, cancelled, replayed or tampered quote; spend cap, insufficient allowance, and either transfer leg failing; zero payout and double redemption. Confirm one testnet mint, fill, settle and redeem from a short-lived series. Publish deployment metadata and verify the contract source through Sourcify/HashScan if available.

### U4. Make the model decision drive a real fill (H8 to H16)

**Owner:** Agent/payments. **Depends on:** paid receipt spike, valid benchmark, quote ABI, and funded market for acceptance.

- [ ] Implement the private hedger CLI and deterministic sizing/guard module. Persist the payment, decision, reservation and result; publish a sanitized HCS decision before submission and link the confirmed result afterward. Fail closed on unknown chain/payment outcome.
- [ ] Prove a real receipt-driven fill on testnet and a separate `HOLD` or guarded rejection. With the same benchmark, vary actual paid spend or policy caps and show a smaller lot or no trade without asking the model for a number. Test wrong payee/asset, invalid enum, stale quote, duplicate receipt across restart, insufficient budget, two concurrent runs and ambiguous broadcast. None may result in an unauthorized or duplicate fill.

### U5. Reconcile and freeze a judge-ready run (target H18 to H24)

**Owners:** UI + integration, with all owners reviewing the evidence. **Depends on:** U2 to U4.

- [ ] Capture one full run: x402 receipt and usage, live/replay label, model decision, HCS and fill, settlement and redemption. Show actual bill versus bill plus hedge with separate fees and identify any basis risk. Also show the `HOLD`/rejection case. Preserve sanitized immutable evidence and an explicitly labeled recorded-run view if the facilitator, RPC or Mirror Node is slow on judging day.
- [ ] Verify every proof link from a fresh browser with no credentials; validate that the dashboard reconciles amounts to the receipts, never displays pending data as settled, and distinguishes simulation, replay data and actual testnet transactions.
- [ ] Finish public README (setup, architecture, how the model makes decisions, methodology and caveats), `.env.example` without keys, chronological commits and reuse/AI disclosures. Record one voiced 2-4 minute demo; submit as **Finalist and Partner Prizes**, Hedera only. Published cutoff: **Dec 6, 2026, 12:00 EST / Dec 7, 00:00 WIB**; aim to upload at least two hours early. Parallelize the buyer pilot with the core build. If the clock forces a cut, finish and capture the real hedge lifecycle first; don't trade away execution or collateral checks.

### U6. Buyer pilot and earnings proof (parallel, H9 to H18)

**Owners:** Payments + integration. An outside team is ready to try the service; schedule the test now. Depends on the U1 payment rail and a reproducible U2 snapshot, not the market deployment. This is not a prerequisite for the U5 core demo.

- [ ] Give the outside team the free preview and payment instructions, then sell and deliver one reproducible snapshot via `GET /v1/index/snapshots/:round` over x402. Verify and deliver idempotently; invalid/unavailable rounds are not chargeable. Keep the demo inventory account separate from the agent-service books so seeded fills aren't represented as external revenue.
- [ ] **Claim Most Profitable only if** an outside team actually pays for a delivered snapshot, the **same agent account** pays for a real input, and `/books` reconciles both confirmations with HashScan links. Separate initial funding, external revenue, expenses/refunds, HBAR fees and trading P&L; HCS ledger is a bonus. No qualifying receipts by the evidence freeze means submit Smartest + Finalist only.

---

## Validation Status and References

Read-only checks during planning: Hashio reported chain ID `296`; Mirror Node returned fungible USDC `0.0.429274` with six decimals; Blocky402 advertised `exact`, `cryptoTransfer` and x402 v2 on `hedera:testnet`. These checks prove endpoint support and token metadata only, not successful payment, funded accounts, provider availability, deployment, or end-to-end execution.

- [Vite static deployment](https://vite.dev/guide/static-deploy), [React Router modes](https://reactrouter.com/start/modes), and [TanStack Start overview](https://tanstack.com/start/latest/docs/framework/react/overview).
- [Hono on Node.js](https://hono.dev/docs/getting-started/nodejs), [Hedera Foundry deployment and verification](https://docs.hedera.com/evm/quickstart/deploy-with-foundry), and [Hedera native HTS testing](https://docs.hedera.com/evm/tools/foundry/forking-advanced-hts).
- [Circle USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses), [Blocky402 quickstart](https://blocky402.com/docs/quickstart/), and [x402 exact scheme](https://docs.x402.org/schemes/exact).
- [ETHGlobal rules](https://ethglobal.com/events/agenticmarkets/info/details) and [Hedera track qualifications](https://ethglobal.com/events/agenticmarkets/prizes/hedera).
