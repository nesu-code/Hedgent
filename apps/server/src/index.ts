import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { HEDERA_TESTNET_CHAIN_ID, PRODUCT_NAME } from '@hedgent/shared';
import { resolveDbPath, resolveInferenceConfig } from './config.js';
import { openState } from './state/db.js';
import { registerInferenceRoutes } from './payments/inference.js';
import { registerBenchmarkRoutes } from './benchmark/routes.js';
import { initBenchmarkStore } from './benchmark/store.js';
import { initHedgeStore } from './agent/store.js';
import { registerProofRoutes } from './agent/proof-routes.js';

// Resolves to apps/web/dist in both dev (src/) and built (dist/) layouts,
// because esbuild output sits at apps/server/dist/index.js, one level from src/index.ts.
const here = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(here, '../../web/dist');
const indexHtmlPath = path.join(webDist, 'index.html');

const app = new Hono();

app.get('/healthz', (c) =>
  c.json({ status: 'ok', app: PRODUCT_NAME, chainId: HEDERA_TESTNET_CHAIN_ID })
);

// Paid inference + read-only public index: registered before the /v1
// fallback. The state DB opens unconditionally (default local data/, already
// gitignored) so read routes never depend on payment or HCS credentials.
// Inference answers an explicit 503 when unconfigured; a partial inference
// configuration refuses to boot at all. The server never calls HCS or any
// write path on request.
const inferenceConfig = resolveInferenceConfig(process.env);
const stateDb = openState(resolveDbPath(process.env));
initBenchmarkStore(stateDb);
initHedgeStore(stateDb);
registerInferenceRoutes(app, inferenceConfig ? stateDb : null, inferenceConfig);
registerBenchmarkRoutes(app, stateDb);
registerProofRoutes(app, stateDb);
app.get('/v1/*', (c) => c.json({ error: 'Not found' }, 404));
app.get('/api/*', (c) => c.json({ error: 'Not found' }, 404));

app.use('/*', serveStatic({ root: webDist }));

// HTML fallback only for exact known page patterns: /, /proof/<id>, /books.
const isPageRoute = (p: string) =>
  p === '/' || p === '/books' || /^\/proof\/[^/]+$/.test(p);

app.use('/*', async (c, next) => {
  if ((c.req.method === 'GET' || c.req.method === 'HEAD') && isPageRoute(c.req.path)) {
    try {
      const html = await readFile(indexHtmlPath, 'utf8');
      return c.html(html);
    } catch {
      return c.text('Web build not found. Run `pnpm build` first.', 503);
    }
  }
  await next();
});

app.notFound((c) => c.json({ error: 'Not found' }, 404));

const port = Number(process.env.PORT ?? 3001);
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`${PRODUCT_NAME} server listening on http://localhost:${info.port}`);
});
