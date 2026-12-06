#!/usr/bin/env node
/**
 * Dev mock of the /v1/try/agent contract, so the /try "Run our AI agent" step can be built and clicked through
 * without the real server. No dependencies.
 *
 *   node apps/web/scripts/mock-try-agent.mjs            # listens on :3099
 *   VITE_API_BASE=http://localhost:3099 pnpm --filter @hedgent/web dev -- --port 5197
 *   (or HEDGENT_API=http://localhost:3099 pnpm --filter @hedgent/web dev, which uses the vite proxy)
 *
 * Env: MOCK_PORT, MOCK_STEP_MS (default 2000), MOCK_EXPIRY_S (default 120), MOCK_SIDE (SHORT|LONG|HOLD, default SHORT),
 *      MOCK_MODE (ok | disabled | busy | limited, default ok).
 * Also answers GET /healthz and a minimal GET /v1/markets from public/demo/v1/markets.json (or public/demo/markets.json).
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { randomUUID, randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.MOCK_PORT ?? 3099);
const STEP_MS = Number(process.env.MOCK_STEP_MS ?? 2000);
const EXPIRY_S = Number(process.env.MOCK_EXPIRY_S ?? 120);
const SIDE = process.env.MOCK_SIDE ?? 'SHORT';
const MODE = process.env.MOCK_MODE ?? 'ok';
const demoDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'demo');

const SCENARIOS = [
  { key: 'gpu', label: 'My GPU bill', seriesId: 'h100-7d' },
  { key: 'idr', label: 'My AI bill in rupiah', seriesId: 'usd-idr-7d' },
];
const STEPS = [
  ['data', 'Paid for market data'],
  ['decision', 'Model made its decision'],
  ['anchor', 'Decision written to Hedera'],
  ['guardrail', 'Safety checks passed'],
  ['order', 'Order prepared'],
];
const hash = () => '0x' + randomBytes(32).toString('hex');
const runs = new Map();
let runsToday = 0;

function view(run) {
  const t = Date.now() - run.startedAt;
  const n = Math.min(STEPS.length, Math.floor(t / STEP_MS));
  const steps = STEPS.map(([key, label], i) => ({
    key, label,
    status: run.state === 'failed' ? 'failed' : i < n ? 'done' : i === n ? 'active' : 'pending',
    ...(key === 'data' && i < n ? { url: 'https://hashscan.io/testnet/transaction/' + run.dataTx } : {}),
    ...(key === 'anchor' && i < n ? { url: run.topicUrl } : {}),
  }));
  let state = run.state;
  if (state === 'running' && n >= STEPS.length) state = SIDE === 'HOLD' ? 'hold' : 'awaiting_approval';
  if (state === 'awaiting_approval' && Date.now() > run.orderExpires) state = 'expired';
  if (state === 'approved_filling' && Date.now() > run.approvedAt + STEP_MS) state = 'filled';
  const out = { runId: run.id, scenario: run.scenario, seriesId: run.seriesId, state, startedAt: run.startedAt, steps };
  if (n >= 3) out.decision = { side: SIDE, reason: SIDE === 'HOLD' ? 'The rate moved less than the fee would cost, so waiting is cheaper.' : 'GPU rental prices rose for three days in a row and the forecast band is wide, so protection against a further rise looks cheap.', hcsSequence: 4242, hcsTopicUrl: run.topicUrl };
  if (['awaiting_approval', 'approved_filling', 'filled', 'expired'].includes(state)) out.order = { side: 'SHORT', units: 2, totalMicros: '1840000', expiresAt: run.orderExpires };
  if (state === 'filled') out.fill = { txHash: run.fillTx, hashscanUrl: 'https://hashscan.io/testnet/transaction/' + run.fillTx };
  return out;
}

const body = (req) => new Promise((ok) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch { ok({}); } }); });

createServer(async (req, res) => {
  const send = (code, data) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' }); res.end(JSON.stringify(data)); };
  const path = (req.url ?? '/').split('?')[0];
  if (req.method === 'OPTIONS') return send(204, {});
  if (path === '/healthz') return send(200, { ok: true });
  if (path === '/v1/markets') {
    for (const f of [join(demoDir, 'v1', 'markets.json'), join(demoDir, 'markets.json')]) if (existsSync(f)) return send(200, JSON.parse(readFileSync(f, 'utf8')));
    return send(200, { markets: [] });
  }
  if (path === '/v1/try/agent' && req.method === 'GET') return send(200, { enabled: MODE !== 'disabled', busy: MODE === 'busy' || [...runs.values()].some((r) => ['running'].includes(view(r).state)), runsToday, dailyMax: 20, scenarios: SCENARIOS });
  if (path === '/v1/try/agent' && req.method === 'POST') {
    const { scenario } = await body(req);
    const sc = SCENARIOS.find((s) => s.key === scenario);
    if (MODE === 'disabled') return send(503, { error: 'try_disabled' });
    if (!sc) return send(400, { error: 'bad_scenario' });
    if (MODE === 'busy') return send(409, { error: 'busy' });
    if (MODE === 'limited') return send(429, { error: 'rate_limited', retryAfterSeconds: 90 });
    const id = randomUUID();
    const topicUrl = 'https://hashscan.io/testnet/topic/0.0.1';
    runs.set(id, { id, scenario: sc.key, seriesId: sc.seriesId, state: 'running', startedAt: Date.now(), orderExpires: Date.now() + (STEPS.length * STEP_MS) + EXPIRY_S * 1000, dataTx: hash(), fillTx: hash(), topicUrl });
    runsToday++;
    return send(202, { runId: id, scenario: sc.key, seriesId: sc.seriesId, state: 'running' });
  }
  const m = path.match(/^\/v1\/try\/agent\/([0-9a-f-]{36})(?:\/(approve|deny))?$/);
  if (m) {
    const run = runs.get(m[1]);
    if (!run) return send(404, { error: 'not_found' });
    if (!m[2]) return send(200, view(run));
    const v = view(run);
    if (v.state === 'expired') return send(409, { error: 'quote_expired' });
    if (v.state !== 'awaiting_approval') return send(409, { error: 'not_awaiting_approval' });
    if (m[2] === 'deny') run.state = 'denied';
    else { run.state = 'approved_filling'; run.approvedAt = Date.now(); }
    return send(200, view(run));
  }
  send(404, { error: 'not_found' });
}).listen(PORT, () => console.log(`mock try-agent on http://localhost:${PORT} (mode ${MODE}, step ${STEP_MS} ms)`));
