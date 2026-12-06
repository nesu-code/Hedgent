import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Hono } from 'hono';
import { openState, inWriteTransaction, startPayment, markConfirmed, markRunning, completeInference } from '../src/state/db.js';
import { initHedgeStore, claimHedgeRun, recordPendingApproval } from '../src/agent/store.js';
import {
  TryAgent, RunLimiter, parseLogLine, buildChildEnv, resolveTryConfig, clientKey, newSteps, applyEvent, finishRun, type ChildLike, type TryRun,
} from '../src/agent/try-agent.js';
import { registerTryRoutes } from '../src/agent/try-routes.js';

const JOB = '11111111-1111-4111-8111-111111111111';
const RUN = '22222222-2222-4222-8222-222222222222';
const iso = '[2026-01-01T00:00:00.000Z]';
const hedgeLine = (o: object) => `${iso} hedge h100-7d ${JSON.stringify(JSON.stringify(o))}`;

class FakeChild extends EventEmitter implements ChildLike {
  pid = 4242;
  stdout = new EventEmitter() as unknown as ChildLike['stdout'];
  stderr = new EventEmitter() as unknown as ChildLike['stderr'];
  say(line: string) {
    (this.stdout as unknown as EventEmitter).emit('data', Buffer.from(line + '\n'));
  }
}

const baseEnv = { HEDGENT_TRY_ENABLED: '1', HEDGER_PRIVATE_KEY: '0xsecret', PUBLISHER_PRIVATE_KEY: '0xpub', MAKER_PRIVATE_KEY: '0xmk', PATH: '/bin', HEDGENT_DB_PATH: ':memory:' } as NodeJS.ProcessEnv;

function harness(env = baseEnv, extra: Partial<ConstructorParameters<typeof TryAgent>[0]> = {}) {
  const db = openState(':memory:');
  initHedgeStore(db);
  const children: { cmd: string; args: string[]; env: Record<string, string>; child: FakeChild }[] = [];
  const killed: number[] = [];
  let t = Date.UTC(2026, 0, 1, 12, 0, 0);
  const logs: string[] = [];
  let n = 0;
  const agent = new TryAgent({
    db, env,
    spawn: (cmd, args, o) => { const child = new FakeChild(); children.push({ cmd, args, env: o.env, child }); return child; },
    killPid: (p) => killed.push(p),
    now: () => t,
    newId: () => (n++ === 0 ? RUN : `33333333-3333-4333-8333-33333333333${n}`),
    sleep: async () => undefined,
    log: (l) => logs.push(l),
    serverRoot: '/srv',
    quoteValidUntil: () => Math.floor(t / 1000) + 60,
    reconcileTries: 2,
    ...extra,
  });
  return { agent, children, killed, logs, advance: (ms: number) => (t += ms), db };
}

const fakeRow = (over = {}) => ({ jobId: JOB, side: 'SHORT', reason: 'because', decisionAnchorJson: JSON.stringify({ topicId: '0.0.123', sequence: '77' }), quoteNonce: '5', units: 3n, totalMicros: 900000n, marketAddress: '0xabc', evidenceHash: '0xdead', ...over });
const lookups = (row: object | null = fakeRow()) => ({ readRun: () => row as never, quoteValidUntil: () => 2_000_000_000 });

function mkRun(): TryRun {
  return { runId: RUN, scenario: 'gpu', seriesId: 'h100-7d', state: 'running', steps: newSteps('$0.01'), decision: null, order: null, fill: null, error: null, startedAt: new Date().toISOString(), jobId: null, expiresAtMs: null, child: null };
}

test('parseLogLine reads the agent log shapes', () => {
  assert.equal(parseLogLine(`${iso} bought snapshot {"seriesId":"h100-7d","purchase":"x"}`)?.kind, 'bought');
  const h = parseLogLine(hedgeLine({ jobId: JOB, outcome: 'hold' }));
  assert.deepEqual(h, { kind: 'hedge', ok: true, result: { jobId: JOB, outcome: 'hold' } });
  assert.deepEqual(parseLogLine(`${iso} hedge h100-7d "market: boom"`), { kind: 'hedge', ok: false, result: null });
  assert.equal(parseLogLine(`${iso} skip: no anchored index yet {"seriesId":"x"}`)?.kind, 'skip');
  assert.equal(parseLogLine('plain text'), null);
});

test('pending order maps to steps, decision and order', () => {
  const run = mkRun();
  applyEvent(run, { kind: 'bought' }, '$0.01', lookups());
  assert.equal(run.steps[0]!.status, 'done');
  assert.equal(run.steps[1]!.status, 'active');
  applyEvent(run, parseLogLine(hedgeLine({ jobId: JOB, outcome: 'pending_approval', side: 'SHORT', units: '3', totalMicros: '900000' }))!, '$0.01', lookups());
  assert.equal(run.state, 'awaiting_approval');
  assert.deepEqual(run.steps.map((s) => s.status), ['done', 'done', 'done', 'done', 'active']);
  assert.equal(run.steps[2]!.label, 'Decision written to Hedera (message #77)');
  assert.equal(run.steps[4]!.label, 'Order waiting for you');
  assert.equal(run.decision?.hcsSequence, '77');
  assert.equal(run.decision?.hcsTopicUrl, 'https://hashscan.io/testnet/topic/0.0.123');
  assert.equal(run.order?.totalMicros, '900000');
  assert.equal(run.order?.expiresAt, '2033-05-18T03:33:20.000Z');
});

test('hold, failures and exit handling', () => {
  const hold = mkRun();
  applyEvent(hold, parseLogLine(hedgeLine({ jobId: JOB, outcome: 'hold' }))!, '$0.01', lookups(fakeRow({ side: 'HOLD' })));
  assert.equal(hold.state, 'hold');
  const bad = mkRun();
  applyEvent(bad, { kind: 'snapshot_failed' }, '$0.01', lookups());
  assert.equal(bad.state, 'failed');
  assert.equal(bad.steps[0]!.status, 'failed');
  const gone = mkRun();
  finishRun(gone, 1, false);
  assert.equal(gone.state, 'failed');
  const slow = mkRun();
  finishRun(slow, null, true);
  assert.match(slow.error!, /too long/);
});

test('RunLimiter: per client interval, daily cap, UTC rollover', () => {
  const l = new RunLimiter(300_000, 2);
  const t0 = Date.UTC(2026, 0, 1, 23, 0, 0);
  assert.equal(l.check('a', t0).ok, true);
  l.record('a', t0);
  const r = l.check('a', t0 + 100_000);
  assert.deepEqual(r, { ok: false, error: 'rate_limited', retryAfterSeconds: 200 });
  l.record('b', t0 + 1000);
  assert.deepEqual(l.check('c', t0 + 2000), { ok: false, error: 'daily_limit' });
  assert.equal(l.runsToday(t0 + 2000), 2);
  assert.equal(l.check('c', Date.UTC(2026, 0, 2, 0, 0, 1)).ok, true);
  assert.equal(l.runsToday(Date.UTC(2026, 0, 2, 0, 0, 1)), 0);
});

test('child env is an allowlist with run caps, no maker or publisher keys', () => {
  const cfg = resolveTryConfig(baseEnv);
  const env = buildChildEnv({ ...baseEnv, RELAYER_PRIVATE_KEY: 'x', HEDGE_MAX_ORDER_MICROS: '999' }, cfg, 'h100-7d');
  assert.equal(env.HEDGER_PRIVATE_KEY, '0xsecret');
  assert.equal(env.PUBLISHER_PRIVATE_KEY, undefined);
  assert.equal(env.MAKER_PRIVATE_KEY, undefined);
  assert.equal(env.RELAYER_PRIVATE_KEY, undefined);
  assert.equal(env.HEDGE_SERIES, 'h100-7d');
  assert.equal(env.HEDGE_APPROVAL_ABOVE_MICROS, '2000000');
  assert.equal(env.HEDGE_MAX_ORDER_MICROS, '1500000');
  assert.equal(env.HEDGE_BUDGET_MICROS, '5000000');
  assert.equal(clientKey((n) => ({ 'x-forwarded-for': '1.1.1.1, 2.2.2.2' } as Record<string, string>)[n]), '1.1.1.1');
});

test('start: disabled, unknown scenario, busy, rate limit, spawns agent', () => {
  assert.deepEqual(harness({ ...baseEnv, HEDGENT_TRY_ENABLED: '' }).agent.start('gpu', 'ip'), { ok: false, status: 503, body: { error: 'try_disabled' } });
  const h = harness();
  assert.equal((h.agent.start('nope', 'ip') as { status: number }).status, 400);
  const first = h.agent.start('gpu', 'ip1');
  assert.equal(first.ok, true);
  assert.deepEqual(h.children[0]!.args.slice(1), ['--once', '--cooldown', '0']);
  assert.equal(h.children[0]!.env.HEDGE_SERIES, 'h100-7d');
  assert.equal(h.agent.start('idr', 'ip2').ok, true);
  assert.equal(h.agent.start('gpu', 'ip3').ok, true);
  assert.equal((h.agent.start('idr', 'ip4') as { status: number }).status, 409);
  h.children[0]!.child.emit('close', 0);
  assert.equal(h.agent.get(RUN)!.state, 'failed');
  const again = h.agent.start('idr', 'ip1');
  assert.equal(again.ok === false && again.status, 429);
  assert.equal(h.children[1]!.env.HEDGE_SERIES, 'usd-idr-7d');
});

test('timeout kills the child by pid', async () => {
  const h = harness(baseEnv, { config: { ...resolveTryConfig(baseEnv), runTimeoutMs: 10 } });
  h.agent.start('gpu', 'ip');
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(h.killed, [4242]);
  h.children[0]!.child.emit('close', null);
  assert.match(h.agent.get(RUN)!.error!, /too long/);
});

function parked(h: ReturnType<typeof harness>) {
  h.agent.start('gpu', 'ip');
  const c = h.children[0]!.child;
  c.say(`${iso} bought snapshot {}`);
  c.say(hedgeLine({ jobId: JOB, outcome: 'pending_approval', side: 'SHORT', units: '3', totalMicros: '900000' }));
  c.emit('close', 0);
  return h.agent.get(RUN)!;
}

test('approve runs approve, hedge, reconcile and ends filled; expiry blocks approve', async () => {
  // parsed rows come from the DB, so fake them in via a stubbed readRun table
  const h = harness();
  const TX = '0.0.7162784-1699564800-000000123';
  inWriteTransaction(h.db, () => {
    startPayment(h.db, { txId: TX, kind: 'inference', resourceId: JOB, payer: '0.0.7326075', payee: '0.0.8011510', amountMicros: 250_000n });
  });
  markConfirmed(h.db, TX, '1699564800.000000123');
  markRunning(h.db, TX);
  completeInference(h.db, TX, 10, 20, 1_700_000_000);
  claimHedgeRun(h.db, { paymentTx: TX, jobId: JOB, seriesId: 'h100-7d', evidenceHash: '0xdead', manifestHash: '0xbb', marketAddress: '0xabc', taker: '0x22', maker: '0x33' });
  recordPendingApproval(h.db, JOB, { side: 'SHORT', reason: 'because', units: 3n, totalMicros: 900000n, quoteNonce: '5', anchorJson: '{"topicId":"0.0.123","sequence":"77"}' });
  const run = parked(h);
  assert.equal(run.state, 'awaiting_approval');
  assert.equal(run.decision?.side, 'SHORT');
  const res = h.agent.approve(RUN);
  assert.equal(res.ok && res.run.state, 'approved_filling');
  assert.equal((h.agent.approve(RUN) as { status: number }).status, 409);
  const finish = async (i: number, out: string) => {
    for (let k = 0; k < 20 && h.children.length <= i; k++) await new Promise((r) => setImmediate(r));
    h.children[i]!.child.say(out);
    h.children[i]!.child.emit('close', 0);
  };
  await finish(1, JSON.stringify({ jobId: JOB, outcome: 'approved' }));
  await finish(2, JSON.stringify({ jobId: JOB, outcome: 'submitted', txHash: '0x' + 'a'.repeat(64) }));
  await finish(3, JSON.stringify({ jobId: JOB, outcome: 'filled', txHash: '0x' + 'a'.repeat(64) }));
  for (let k = 0; k < 20; k++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(h.children.slice(1).map((c) => c.args[1]), ['approve', 'hedge', 'reconcile']);
  assert.equal(h.children[2]!.env.HEDGENT_MARKET_ADDRESS, '0xabc');
  assert.equal(h.children[2]!.env.HEDGE_SNAPSHOT_EVIDENCE_HASH, '0xdead');
  assert.equal(h.children[2]!.args[2], 'h100-7d');
  const done = h.agent.get(RUN)!;
  assert.equal(done.state, 'filled');
  assert.match(done.fill!.hashscanUrl!, /hashscan\.io\/testnet\/transaction\/0xa/);
});

test('an expired quote cannot be approved and the run becomes expired', () => {
  const h = harness();
  const run = parked(h);
  assert.equal(run.state, 'awaiting_approval');
  h.advance(61_000);
  const r = h.agent.approve(RUN);
  assert.deepEqual(r.ok === false && { s: r.status, b: r.body }, { s: 409, b: { error: 'quote_expired' } });
  assert.equal(h.agent.get(RUN)!.state, 'expired');
  assert.equal(h.children.length, 1);
});

test('deny spawns market deny and ends denied', () => {
  const h = harness();
  parked(h);
  const r = h.agent.deny(RUN);
  assert.equal(r.ok && r.run.state, 'denied');
  assert.deepEqual(h.children[1]!.args.slice(1), ['deny', JOB]);
});

test('routes: validation, no-store, no secrets', async () => {
  const h = harness();
  const app = new Hono();
  registerTryRoutes(app, h.agent);
  const get = await app.request('/v1/try/agent');
  assert.equal(get.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Object.keys(await get.json()).sort(), ['busy', 'dailyMax', 'enabled', 'runsToday', 'scenarios']);
  assert.equal((await app.request('/v1/try/agent/not-a-uuid')).status, 400);
  assert.equal((await app.request(`/v1/try/agent/${RUN}`)).status, 404);
  assert.equal((await app.request('/v1/try/agent', { method: 'POST', body: '{bad' })).status, 400);
  const post = await app.request('/v1/try/agent', { method: 'POST', body: JSON.stringify({ scenario: 'gpu', seriesId: 'evil' }), headers: { 'x-forwarded-for': '9.9.9.9' } });
  assert.equal(post.status, 202);
  const body = await post.json() as { runId: string; seriesId: string };
  assert.equal(body.seriesId, 'h100-7d');
  const status = await (await app.request(`/v1/try/agent/${body.runId}`)).text();
  assert.ok(!status.includes('0xsecret'));
  assert.equal((await app.request(`/v1/try/agent/${body.runId}/approve`, { method: 'POST' })).status, 409);
  const ips = ['1.1.1.1', '2.2.2.2', '3.3.3.3'];
  const codes: number[] = [];
  for (const ip of ips) codes.push((await app.request('/v1/try/agent', { method: 'POST', body: JSON.stringify({ scenario: 'idr' }), headers: { 'x-forwarded-for': ip } })).status);
  assert.deepEqual(codes, [202, 202, 409]); // the first run above plus two more make 3; the fourth is refused
});
