# The Hedgent API server image. Build from the repo root: docker build --platform linux/amd64 -f deploy/backend/Dockerfile .
FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3 make g++ \
 && rm -rf /var/lib/apt/lists/* && corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY contracts/package.json contracts/
RUN pnpm install --frozen-lockfile --filter @hedgent/server... --config.confirmModulesPurge=false
COPY apps/server apps/server
COPY packages/shared packages/shared
# A recorded copy of the markets and runs; the container's disk is empty on every cold start.
COPY deploy/backend/seed /app/seed
RUN mkdir -p /app/data/agent /app/data/signatures && cp /app/seed/hedgent.sqlite /app/seed/exposures.json /app/data/
ENV PORT=3001 HEDGENT_DB_PATH=/app/data/hedgent.sqlite HEDGENT_SIGNATURE_DIR=/app/data/signatures \
    HEDGENT_TRY_EXPOSURES_FILE=/app/data/exposures.json HEDGENT_PUBLIC_ORIGIN=http://localhost:3001
WORKDIR /app/apps/server
EXPOSE 3001
CMD ["node_modules/.bin/tsx", "src/index.ts"]
