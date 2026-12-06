import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { HEDERA_TESTNET_CHAIN_ID, PRODUCT_NAME } from '@hedgent/shared';
import { resolveAdvisorConfig, resolveDbPath, resolveInferenceConfig, resolveSnapshotSalesConfig } from './config.js';
import { openState } from './state/db.js';
import { registerInferenceRoutes } from './payments/inference.js';
import { registerSnapshotRoutes } from './payments/snapshots.js';
import { registerAdvisorRoutes } from './payments/advisor.js';
import { registerBenchmarkRoutes } from './benchmark/routes.js';
import { initBenchmarkStore } from './benchmark/store.js';
import { initHedgeStore } from './agent/store.js';
import { registerProofRoutes } from './agent/proof-routes.js';
import { TryAgent } from './agent/try-agent.js';
import { registerTryRoutes } from './agent/try-routes.js';
import { registerRunwayRoutes } from './agent/runway.js';
import { initMarketStore } from './market/store.js';
import { registerMarketRoutes } from './market/routes.js';
import { registerSettlementRoutes } from './market/settlement-routes.js';
import { initQuoteStore, registerQuoteRoutes, resolveQuoteConfig } from './market/quote-routes.js';
import { chainInventory, chainNonceUsed } from './market/inventory.js';
import { initBookStore, registerBookRoutes, resolveBookConfig } from './market/book.js';
import { chainBalance, registerPositionRoutes } from './market/positions.js';
import { registerTradeRoutes } from './market/trades.js';
import { registerAgentRoutes } from './agent/identity-routes.js';
import { initIdentityStore } from './agent/identity-store.js';
import { initHcs10Store } from './agent/hcs10-store.js';

// Resolves to apps/web/dist in both dev (src/) and built (dist/) layouts,
// because esbuild output sits at apps/server/dist/index.js, one level from src/index.ts.
const here = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(here, '../../web/dist');
const indexHtmlPath = path.join(webDist, 'index.html');

const app = new Hono();

app.get('/healthz', (c) =>
  c.json({ status: 'ok', app: PRODUCT_NAME, chainId: HEDERA_TESTNET_CHAIN_ID })
);

const inferenceConfig = resolveInferenceConfig(process.env);
const snapshotConfig = resolveSnapshotSalesConfig(process.env);
const stateDb = openState(resolveDbPath(process.env));
initBenchmarkStore(stateDb);
initHedgeStore(stateDb);
initMarketStore(stateDb);
initQuoteStore(stateDb);
initBookStore(stateDb);
initIdentityStore(stateDb);
initHcs10Store(stateDb);
registerInferenceRoutes(app, inferenceConfig ? stateDb : null, inferenceConfig);
const advisorConfig = resolveAdvisorConfig(process.env);
registerSnapshotRoutes(app, stateDb, snapshotConfig, undefined, advisorConfig);
const quoteConfig = resolveQuoteConfig(process.env);
registerAdvisorRoutes(app, stateDb, advisorConfig, quoteConfig?.spreadBps ?? 200n);
registerBenchmarkRoutes(app, stateDb);
registerProofRoutes(app, stateDb);
registerRunwayRoutes(app, stateDb);
registerTryRoutes(app, new TryAgent({ db: stateDb, env: process.env }));
registerAgentRoutes(app, stateDb);
registerMarketRoutes(app, stateDb);
registerSettlementRoutes(app, stateDb);
registerQuoteRoutes(app, stateDb, quoteConfig, chainInventory, undefined, chainNonceUsed);
registerBookRoutes(app, stateDb, {
  config: resolveBookConfig(process.env),
  house: quoteConfig,
  readInventory: chainInventory,
  readNonceUsed: chainNonceUsed,
});
registerPositionRoutes(app, stateDb, chainBalance);
registerTradeRoutes(app, stateDb);
app.get('/v1/*', (c) => c.json({ error: 'Not found' }, 404));
app.get('/api/*', (c) => c.json({ error: 'Not found' }, 404));

app.use('/*', serveStatic({ root: webDist }));

// HTML fallback only for exact known page patterns: /, /proof/<id>, /books.
const isPageRoute = (p: string) =>
  p === '/' || p === '/app' || p === '/console' || p === '/books' || /^\/proof\/[^/]+$/.test(p);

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
