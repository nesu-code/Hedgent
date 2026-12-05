# Hedgent

Scaffold for the Hedgent agentic-markets hackathon build: a cost-risk market where AI agents hedge inference cost exposure with bounded, fully collateralized positions on Hedera.

**This is a scaffold-only preview.** There is no wallet integration, no payments, no signing, no HTS tokens, no SQLite persistence, and no live market. Nothing on any page represents a real balance, fill, or run.

The end-to-end implementation plan lives at [`docs/plans/2026-12-05-001-feat-hedgent-e2e-plan.md`](docs/plans/2026-12-05-001-feat-hedgent-e2e-plan.md).

## Prerequisites

- Node.js >= 24
- pnpm 10.33.2 (pinned via the `packageManager` field; `corepack enable` if needed)
- Foundry (`forge`) for the contracts workspace check

## Layout

```
apps/web          React + Vite SPA, React Router v7 Declarative Mode
apps/server       Hono on Node.js — API + static host for the web build
packages/shared   Shared TypeScript constants (chain config)
contracts/        Foundry workspace (empty src/test — no contracts yet)
docs/plans/       Implementation plan
```

## Run

```bash
pnpm install
pnpm dev        # web dev server (Vite, default 5173) + API server (port 3001)
```

The Vite dev server proxies `/healthz` to the API server.

## Production check

```bash
pnpm build      # builds web, then bundles server with esbuild
pnpm start      # serves everything on http://localhost:3001 (PORT env overrides)
```

In production the Hono server serves the built SPA on the same origin. The HTML
fallback applies only to the known page routes (`/`, `/proof/<id>`, `/books`);
`/api/*`, `/v1/*` and missing asset files return 404.

## Checks

```bash
pnpm typecheck
pnpm build
forge build --root contracts   # compiles the (currently empty) contracts workspace
curl -fsS http://localhost:3001/healthz
```

## Next phase

HTS token minting plus x402 payment rail, per the implementation plan — the scaffold deliberately contains none of that yet.

## Credits

Scaffold and landing page built with AI assistance. Visual direction references a sibling concept landing page developed for the same project; no media assets, videos, or external URLs are reused from it — all artwork here is original SVG/CSS generated for this repo.
