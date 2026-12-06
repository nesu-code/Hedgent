/** Public "try the agent" API. Every response is uncached; the client never supplies series, job, address or env values. */
import type { Context, Hono } from 'hono';
import { UUID_RE } from '../lib/guards.js';
import { clientKey, publicRun, type TryAgent } from './try-agent.js';

export function registerTryRoutes(app: Hono, agent: TryAgent): void {
  const json = (c: Context, body: unknown, status: 200 | 202 | 400 | 404 | 409 | 429 | 503 = 200) => {
    c.header('cache-control', 'no-store');
    return c.json(body as Record<string, unknown>, status);
  };

  app.get('/v1/try/agent', (c) => json(c, agent.info()));

  app.post('/v1/try/agent', async (c) => {
    let scenario: unknown;
    try {
      const body: unknown = await c.req.json();
      scenario = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).scenario : undefined;
    } catch {
      scenario = undefined;
    }
    const res = agent.start(scenario, clientKey((n) => c.req.header(n)));
    if (!res.ok) return json(c, res.body, res.status);
    const { runId, scenario: sc, seriesId } = res.run;
    return json(c, { runId, scenario: sc, seriesId, state: 'running' }, 202);
  });

  const withRun = (act: 'get' | 'approve' | 'deny') => async (c: Context) => {
    const id = c.req.param('runId') ?? '';
    if (!UUID_RE.test(id)) return json(c, { error: 'invalid_run_id' }, 400);
    if (!agent.cfg.enabled) return json(c, { error: 'try_disabled' }, 503);
    if (act === 'get') {
      const run = agent.get(id);
      return run ? json(c, publicRun(run)) : json(c, { error: 'run_not_found' }, 404);
    }
    const res = act === 'approve' ? agent.approve(id) : agent.deny(id);
    if (!res.ok) return json(c, res.body, res.status);
    return json(c, publicRun(res.run), 202);
  };
  app.get('/v1/try/agent/:runId', withRun('get'));
  app.post('/v1/try/agent/:runId/approve', withRun('approve'));
  app.post('/v1/try/agent/:runId/deny', withRun('deny'));
}
