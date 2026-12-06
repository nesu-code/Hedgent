# Backend deploy

The public demo API runs as one container (`deploy/backend/Dockerfile`) on a Dokploy host, behind Traefik with
HTTPS. The Cloudflare Pages site proxies `/v1/*` to it through a Pages Function (`LIVE_API` secret), so a visitor
never needs the API address and the laptop can be off.

1. Seed a recorded database: `sqlite3 data/hedgent.sqlite ".backup deploy/backend/seed/hedgent.sqlite"` and copy
   `data/exposures.json` into `deploy/backend/seed/` (the seed is git-ignored; the container disk starts from it).
2. Build: `docker build --platform linux/amd64 -f deploy/backend/Dockerfile -t hedgent-backend:test .`
3. Ship the image to the host (`docker save | ssh host docker load`) and run it as a Dokploy compose service with
   `image: hedgent-backend:test`, `pull_policy: never`, a memory limit, and the env from `.env.example`
   (keys go in the host's env store, never in git).
4. Point the Pages Function at it: `wrangler pages secret put LIVE_API --project-name usehedgent`, then redeploy.

Cloudflare Containers is not used: it needs the Workers Paid plan.
