# Hedera Agent Accounts: status and plan

**Not integrated.** As of 2026-12-06 we found nothing public that can be used on testnet without joining the
early-access program, so nothing here is faked.

## What is public

- Product page, [hedera.com/agent-accounts](https://hedera.com/agent-accounts.md): wallets where an owner sets daily
  limits, per-transaction caps, time-based restrictions and a recipient allowlist; large transfers can need 2FA;
  an audit trail; non-custodial ("governed by smart contracts that only you can configure"). It mentions a wallet SDK
  and one API, and access is through an **Early Access form**. No testnet statement, no pricing.
- Press coverage ([crypto-economy, 2026-10-08](https://crypto-economy.com/hedera-launches-agent-accounts-for-ai-agents-to-transact-autonomously-on-chain/)):
  runs on "Agentic Payment Services" (MCP server, REST API, transaction relayer), HBAR/USDC, x402-compatible,
  audit via HCS. A roadmap (limited testing, public testnet, then mainnet) is quoted with dates that already passed,
  so the real status is unclear. Announcement: hedera.com/blog/introducing-hedera-agent-accounts/.

## What is not public

- The product page names an npm package `@hedera/agent-wallet-sdk`; `npm view` returns 404, so it is not published.
- No GitHub repo, no contract addresses or ABIs, no API reference, no testnet endpoint found.
- The open-source [Hedera Agent Kit](https://github.com/hashgraph/hedera-agent-kit-js) is a different product (tools
  for LLM frameworks, with policy hooks); it does not provide on-chain spending limits.

Access needed: early-access approval from Hedera (form on the product page), which then should give the SDK/API and
a testnet account type. We have not applied.

## How our existing caps map to the concept

| Agent Accounts control | Hedgent today (enforced in code, off-chain) |
|---|---|
| Per-transaction cap | `HEDGE_MAX_ORDER_MICROS`, `HEDGE_MAX_ORDER_UNITS`, quote `maxUnits` |
| Daily / period limit | `HEDGE_BUDGET_MICROS` per series; size = min(risk bps of the bill, order, budget, wallet, inventory) |
| Balance bound | wallet balance cap on every order |
| Recipient allowlist | only the configured market contract, maker quotes bound to the taker, x402 payee fixed by `INFERENCE_PAYEE_ID` |
| 2FA for large transfers | human approval above `HEDGE_APPROVAL_ABOVE_MICROS` (implemented and unit-tested, not run live) |
| Audit trail | decision anchored to HCS before any fill |

The difference: our caps live in our server, so a compromised server holding the key could ignore them. An agent
account would enforce an equivalent bound on-chain, independent of our code.

## Integration plan (when access exists)

1. Create an agent account for the hedger funded from the operator wallet, with a per-transaction cap, a daily limit
   and an allowlist of the x402 payees and the market contract.
2. Route the hedger's x402 payments (data, inference) through the agent account's API/relayer instead of the raw key.
3. Guardrail layer: read the account's remaining daily limit and per-transaction cap and add them as one more
   `min(...)` term in the sizing function (`apps/server/src/agent/policy.ts`); if the account refuses, treat it as a HOLD
   and anchor the reason.
4. Test: unit tests with a stubbed limit reader; one live testnet run that tries to exceed the cap and shows the refusal.
