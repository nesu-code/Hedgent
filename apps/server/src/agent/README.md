# Executable hedge + settlement (private operator commands)

One-shot testnet hedge lifecycle. Every command is operator-invoked; there is
no automatic seller, agent loop, or retry anywhere.

## Configuration

| Variable | Meaning |
|---|---|
| `HEDGER_PRIVATE_KEY` | raw lowercase `0x` + 64 hex; ECDSA key whose EVM address must match the mirror-node `evm_address` of `INFERENCE_PAYER_ID` (same account as x402 payer) |
| `PUBLISHER_PRIVATE_KEY` | raw lowercase `0x` + 64 hex; must match the contract `publisher` |
| `HEDGENT_MARKET_ADDRESS` | deployed market EVM address |
| `HEDGE_RISK_BPS` | 1..10000 — share of the paid inference bill exposed |
| `HEDGE_BUDGET_MICROS` | total series budget cap |
| `HEDGE_MAX_ORDER_MICROS` / `HEDGE_MAX_ORDER_UNITS` | per-order caps |
| `DECISION_MODEL` + provider key | decision seam (side selection); provider per `LLM_PROVIDER` (`openai`/`heurist`/`tokenrouter`), key `OPENAI_API_KEY`/`HEURIST_API_TOKEN`/`TOKENROUTER_API_KEY` |
| HCS env (`HCS_ACCOUNT_ID`/`HCS_PRIVATE_KEY`/`HCS_TOPIC_ID`) | decision anchoring; required before any fill |
| `MAKER_PRIVATE_KEY` | quote signing only (`quote` CLI); must match contract `maker` — never used to move funds |

Sizing inputs are re-verified on-chain (quote signature recovery against the
contract `hashQuote`, nonce unused, deadline, maker claims inventory, hedger
collateral min(balance, allowance)). Approvals are never created by the CLI —
prepare them manually as a separate deliberate step.

## Commands

```sh
pnpm --filter @hedgent/server quote LONG|SHORT <maxUnits> <unitPriceMicros> <validUntil> <nonce> <taker> > quotes.json
pnpm --filter @hedgent/server market hedge <seriesId> <jobId> <quotes.json>
pnpm --filter @hedgent/server market reconcile <jobId>
pnpm --filter @hedgent/server market settle <seriesId> <evidenceHash>
pnpm --filter @hedgent/server market reconcile-action settle:<seriesId>
pnpm --filter @hedgent/server market redeem <jobId>
pnpm --filter @hedgent/server market reconcile-action redeem:<jobId>
```

`quote` signs one taker-bound EIP-712 quote and prints a one-element JSON
array; combine two runs' output into the final file manually. It validates
chain id 296, initialized market, maker key match, unused nonce, and
`chainTime < validUntil < expiry` before signing. It never creates approvals:
maker claim approval, exact collateral minting, hedger USDC and redeem
allowances are manual steps in `contracts/README.md`.

`quotes.json`: array of 1–2 signed quotes with distinct sides and nonces:
`{side,maxUnits,unitPriceMicros,validUntil,nonce,taker,signature}` — integers
as canonical decimal strings, 65-byte lowercase hex signature.

## Flow honesty

- `hedge` consumes a FULFILLED inference payment, re-confirmed on the mirror
  node before the model call. The AI chooses only the side; sizing is the pure
  deterministic policy. The exact `{side, units}` is HCS-anchored before
  broadcast; if any input changes between anchoring and signing the run is
  rejected — the anchor never reports one size while another is filled.
- Tx hash + sender nonce are persisted BEFORE broadcast. Any uncertain
  broadcast stays SUBMITTED; `reconcile` reads the receipt by exact hash only.
  Pending/missing receipts fail closed — budget stays committed. A reverted
  receipt marks REVERTED (job can never be replayed). A successful receipt
  without the exact matching TradeFilled event stays unresolved.
- `settle`/`redeem` use the same exactly-once `market_actions` table:
  reserved before signing, no blind retry, confirmed only by decoding the
  exact event from the receipt.
- Locked states (DECIDING/RESERVED/SUBMITTED) are never auto-cleared.

## Proof endpoint

`GET /v1/proof/:seriesId` — read-only sanitized evidence chain: payment
amounts/usage, decision side + public reason with HCS links, fill/settlement/
redemption records with HashScan links. Bill comparison
(`paid + entry cost - payout`) appears only after a verified redemption and
only for `live` series — replay data never claims real cost movement.

## Remaining test requirements (not yet done)

- native HTS behavior of the market contract on testnet (funded spike per
  contracts/README) — mock tests do not prove native mint/burn/transfer
- end-to-end dry-run of hedge -> reconcile -> settle -> redeem on testnet
- quote seed/maker preparation tooling (not yet implemented)
- provider decision seam behavior against the live selected provider
