# Deploy the web app on Vercel

`apps/web` is a static Vite app. The Hedgent API (`apps/server`) is not hosted by Vercel.

## Steps

1. Import the repository in Vercel.
2. Root directory: `apps/web`. Framework preset: Vite.
3. Optional env `VITE_API_BASE`: a public URL of the live server, for example a tunnel to `localhost:3001`. Leave it unset for the same origin.

## Live or snapshot

The site tries the live API first (4 second timeout) and remembers the answer for 30 seconds. If the API is unset, unreachable, returns a 5xx or answers with something that is not JSON, every page reads the recorded files in `apps/web/public/demo/` instead, and a banner says so. Prices there are real Hedera testnet data from the capture time, not live. Anything that sends data (the quote request) is never faked: it fails with the error code `demo_mode`. "Try again" in the banner probes the live API again.

Markets whose expiry has passed since the capture show as ended; the rest are marked Snapshot with their real expiry date.

## Refresh the snapshot

With the server running on `localhost:3001` (override with `SNAPSHOT_API`):

```sh
pnpm --filter @hedgent/web snapshot
git add apps/web/public/demo && git commit -m "chore(web): refresh demo snapshot"
```
