# Hedgent — agent notes

## Commit rules (ETHGlobal reviews history)
- Commit every change as soon as it works. One logical change per commit; never batch unrelated work.
- Conventional commits (`feat(scope): …`, `fix(scope): …`, `docs: …`, `build(scope): …`).
- Author is the repo owner only. **Never add AI attribution to commits**: no `Co-Authored-By` trailers for agents and no "Generated with …" lines.
- Before committing, check every branch/worktree for uncommitted work: `git worktree list`, `git status`, `git stash list`.
- Never commit `.env`, `data/`, `signatures/`, or `apps/server/:memory:*`.

## Verify
- Server tests: `pnpm --filter @hedgent/server test`
- Contract tests: `forge test --root contracts`
- Typecheck: `pnpm -r typecheck`

## Env
Commands read the process env and do not auto-load `.env`. Export it first: `set -a && . ./.env && set +a`.

## Fast end-to-end simulation (real testnet, ~6 min)
```sh
set -a && . ./.env && set +a
pnpm --filter @hedgent/server sim:e2e --open 300 --move 10 [--keep-server]
```
- Deploys a short-lived market, provisions HTS claims (~100 HBAR from the publisher), and runs the maker, participant-wallet, AI hedger, settle and redeem paths. Asserts exact payouts and an empty vault.
- Each run is isolated under `data/sim/<runId>/` (its own SQLite, server port, and participant key).
- Do not run two sims, or a sim plus manual maker txs, at the same time: they share the maker/hedger nonces.
- If a run fails after deploy, recover before `expiry + 1200s`: publish a settlement index into that run's DB, `market settle`, then redeem every holder. Otherwise collateral locks forever.
- View it in the console: `HEDGENT_API=<api from the summary> pnpm --filter @hedgent/web dev`, then open `/app` (use `--keep-server`).
- Rates are synthetic and labeled so. A sim proves the mechanism, not cost movement.

## Testnet gotchas
- Hashio drops requests intermittently; use a retrying transport for scripts.
- CLI stdout is JSON; `npx` writes warnings to stderr, so never merge the two streams when parsing.

## Spot sources and perp context
- Spot feeds (`apps/server/src/benchmark/spot-feed.ts`): sauce reads Kraken, MEXC, CoinGecko and SaucerSwap (3-of-4, 10% outlier cut); btc, eth, hbar and gold read Coinbase, Kraken, Binance, CoinGecko and Hyperliquid (3-of-5); usdt-peg stays on the first four; usd-idr reads open.er-api, Frankfurter, Coinbase FX and Indodax (3-of-4, 2% cut, two daily sources, up to 4 days old still counts). A market's sources are frozen by the hashed `gpuSku` label, so older markets keep their four (`spotSourcesFor`).
- `agent/perp-context.ts` adds one Hyperliquid funding/open-interest line to the hedge prompt. It is advisory context for the model, never a settlement input, and returns null on any failure.
