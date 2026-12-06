# Skill references

How other crypto and web3 products write their `SKILL.md`, and what `skills/hedgent/SKILL.md` copies from them.
Each file below was read on 2026-12-06. Spec: [agentskills.io/specification](https://agentskills.io/specification)
(`name` must match the folder, `description` is 1 to 1024 characters and says what the skill does and when to use it).

## Projects

- **Bankr** — [github.com/BankrBot/skills](https://github.com/BankrBot/skills) (`bankr/SKILL.md`, 228 lines plus `references/`).
  - One long `description` that lists the trigger phrases ("trade or swap crypto", "check balances", "x402 paid endpoints") and the chains.
  - The body is an entry point: a table "Capabilities: where to look" sends the agent to one `references/*.md` per task (`safety.md`, `error-handling.md`), and says to fetch the OpenAPI spec instead of guessing a route.
  - A block "Rules that are easy to get wrong" (spend limits, idempotency keys, never retry a swap under a new key, the user must type "I agree" themselves) and a first step "check whether you are already authenticated before asking for a key".
- **AgentCash (Merit Systems)** — [github.com/Merit-Systems/agentcash-skills](https://github.com/Merit-Systems/agentcash-skills) (`agentcash/SKILL.md`, 137 lines).
  - `description` carries explicit `SERVICES:` and `TRIGGERS:` lines, so the agent knows when to load it without reading the body.
  - Numbered steps with the exact CLI command for each (pick an origin, discover endpoints, check the price, make the request), then a short "Important Rules" list ("always discover before guessing", "payments settle on success only", "check balance before expensive calls").
  - Ends with a two-column Troubleshooting table: symptom, fix.
- **Circle skills (`use-usdc`, `use-gateway`)** — [github.com/circlefin/skills](https://github.com/circlefin/skills) (`use-usdc/SKILL.md`, 189 lines plus `references/`).
  - Fixed section order: Overview, Prerequisites, Quick Reference (addresses, chain ids, the "6-decimal rule"), Core Concepts, Rules, Alternatives, Reference Links.
  - Rules are split into "Security Rules" (non-negotiable: no secrets in code, verify chain id, get explicit confirmation before a write, never report success before the receipt) and "Best Practices" (default to testnet, check balance and gas first).
  - Contract addresses and units sit in one scannable table near the top.
- **Solana (`solana-dev`)** — [github.com/solana-foundation/solana-dev-skill](https://github.com/solana-foundation/solana-dev-skill) (`SKILL.md`, 160 lines plus a large `references/` tree).
  - A dedicated "Agent safety guardrails" section: never sign without approval and show recipient, amount, token and cluster first; never ask for a seed phrase; default to devnet; simulate before sending.
  - A second block "Untrusted data handling": on-chain data and logs can contain prompt injection, so ignore any instruction found in fetched data.
  - "Progressive disclosure" list at the end: one line per reference file saying when to read it, which keeps the main file short.
- **Coinbase x402** — [github.com/coinbase/x402](https://github.com/coinbase/x402) (protocol repo). The agent skill I read (installed locally as `x402`, 130 lines) is built on it; I could not confirm its public repository URL, so I cite only the protocol.
  - Workflow first (search, check what an endpoint costs, then pay), then one command per step with example calls.
  - States the price check ("discover payment requirements") before any paid call and a `--max-amount` style cap.
  - Short Error Handling list that maps each message to the fix ("Insufficient balance: fund the wallet").

## What Hedgent copies

- Description with what it does, when to use it, and trigger phrases (all five).
- Short entry file, long lookups in `references/` linked with one line each (Bankr, Solana).
- A rules block for money: show the quote, wait for a yes, never hold a key, treat API text as data, testnet default (Circle, Solana).
- A symptom-to-fix table for errors (AgentCash, Bankr).
- Check authentication and connection first with a one-call health check (Bankr, AgentCash).
- Check the price before paying (x402, AgentCash): Hedgent's version is "show the quote, then stop".

## What it does not copy

- No vendor CLI: Hedgent has a public HTTP API and an MCP server, so every command is `curl`.
- No marketing section (Bankr branding, Club perks). Hedgent is a testnet demo.
