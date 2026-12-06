import test from 'node:test';
import assert from 'node:assert/strict';
import * as tools from '../src/mcp/tools.js';
import type { FetchLike, ToolContext } from '../src/mcp/tools.js';

const ADDR = '0xa63a95ec05cbdf2efad07bb1ad55ca99ebe570a8';
const TAKER = '0x1111111111111111111111111111111111111111';

interface Call {
  url: string;
  method?: string;
  body?: string;
  redirect?: string;
  hasSignal: boolean;
}

function mock(routes: Record<string, { status?: number; body?: unknown; headers?: Record<string, string>; text?: string }>): { ctx: ToolContext; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    calls.push({ url, method: init?.method, body: init?.body, redirect: init?.redirect, hasSignal: !!init?.signal });
    const path = url.replace('http://api.test', '');
    const r = routes[`${init?.method ?? 'GET'} ${path}`];
    if (!r) throw new Error(`unmocked ${path}`);
    const headers = r.headers ?? {};
    return { status: r.status ?? 200, headers: { get: (n: string) => headers[n.toLowerCase()] ?? null }, text: async () => r.text ?? JSON.stringify(r.body) };
  };
  return { ctx: { fetch: fetchFn, baseUrl: 'http://api.test/', now: () => 1_000_000_000_000 }, calls };
}

const market = (over: Record<string, unknown> = {}) => ({
  address: ADDR, seriesId: 'hbar-v2-7d', status: 'open', version: 2, expiry: 1_000_000_600, hashscanUrl: 'https://hashscan.io/x',
  index: { indexE6: '99868000' }, fairMicros: { long: '497360', short: '502640' },
  underlying: { kind: 'hbar-usd', label: 'HBAR/USD', paysMoreIf: 'HBAR/USD rises', price: { unit: 'USD', baseline: 0.048485, current: 0.048421, lower: 0.036364, upper: 0.060606, decimals: 4 } },
  ...over,
});

test('list_markets is price-first and filters by status', async () => {
  const { ctx } = mock({ 'GET /v1/markets': { body: { markets: [market(), market({ address: '0x' + '2'.repeat(40), status: 'settled' })] } } });
  const all = await tools.listMarkets(ctx);
  assert.ok(all.ok);
  const d = all.data as { count: number; markets: Record<string, any>[] };
  assert.equal(d.count, 2);
  assert.equal(d.markets[0].underlyingPrice.current, 0.048421);
  assert.equal(d.markets[0].secondsLeft, 600);
  assert.equal(d.markets[1].secondsLeft, null);
  const open = await tools.listMarkets(ctx, { status: 'open' });
  assert.ok(open.ok && (open.data as { count: number }).count === 1);
  assert.equal((await tools.listMarkets(ctx, { status: 'bogus' })).ok, false);
});

test('get_market computes fair * 1.02 for 10 claims, capped at $1 per claim', async () => {
  const { ctx, calls } = mock({
    [`GET /v1/markets/${ADDR}`]: { body: market({ fairMicros: { long: '990000', short: '500000' } }) },
  });
  const res = await tools.getMarket(ctx, { address: ADDR.toUpperCase().replace('0X', '0x') });
  assert.ok(res.ok);
  const c = (res.data as any).indicativeCostFor10Claims;
  assert.equal(c.LONG_Rises.pricePerClaimUsd, 1);
  assert.equal(c.LONG_Rises.costUsd, 10);
  assert.equal(c.SHORT_Falls.pricePerClaimUsd, 0.51);
  assert.equal(c.SHORT_Falls.costUsd, 5.1);
  assert.equal(calls[0]!.url, `http://api.test/v1/markets/${ADDR}`);
  assert.equal(calls[0]!.redirect, 'manual');
  assert.ok(calls[0]!.hasSignal);
});

test('get_market rejects a bad address without calling the API', async () => {
  const { ctx, calls } = mock({});
  for (const a of ['0x123', 'nope', undefined, `0x${'g'.repeat(40)}`, '../etc']) {
    const res = await tools.getMarket(ctx, { address: a });
    assert.equal(res.ok, false);
  }
  assert.equal(calls.length, 0);
});

test('price_history returns the latest N points and validates input', async () => {
  const points = Array.from({ length: 10 }, (_, i) => ({ evidenceHash: `0x${i}`, observedAt: i, indexE6: '100000000' }));
  const { ctx } = mock({ 'GET /v1/index/history/h100-7d': { body: { seriesId: 'h100-7d', points } } });
  const res = await tools.priceHistory(ctx, { seriesId: 'h100-7d', limit: 3 });
  assert.ok(res.ok);
  assert.deepEqual((res.data as any).points.map((p: any) => p.observedAt), [7, 8, 9]);
  assert.equal((await tools.priceHistory(ctx, { seriesId: 'h100-7d', limit: 0 })).ok, false);
  assert.equal((await tools.priceHistory(ctx, { seriesId: 'h100-7d', limit: 501 })).ok, false);
  assert.equal((await tools.priceHistory(ctx, { seriesId: '../x' })).ok, false);
});

test('quote posts the right body and states it is not executed', async () => {
  const body = { quote: { side: 'LONG', signature: '0xsig' }, totalMicros: '510000', fairMicros: '500000' };
  const { ctx, calls } = mock({ 'POST /v1/quotes': { body } });
  const res = await tools.quote(ctx, { market: ADDR, side: 'LONG', units: 1, taker: TAKER });
  assert.ok(res.ok);
  const d = res.data as any;
  assert.equal(d.executed, false);
  assert.match(d.notice, /NOT EXECUTED/);
  assert.equal(d.totalCostUsd, 0.51);
  assert.deepEqual(JSON.parse(calls[0]!.body!), { market: ADDR, side: 'LONG', units: 1, taker: TAKER });
});

test('quote rejects invalid input', async () => {
  const { ctx, calls } = mock({});
  const base = { market: ADDR, side: 'LONG', units: 1, taker: TAKER };
  for (const bad of [{ side: 'BUY' }, { units: 0 }, { units: 11 }, { units: 1.5 }, { units: '2' }, { taker: '0xabc' }, { market: 'x' }]) {
    assert.equal((await tools.quote(ctx, { ...base, ...bad })).ok, false);
  }
  assert.equal(calls.length, 0);
});

test('upstream errors carry status and message', async () => {
  const { ctx } = mock({ 'POST /v1/quotes': { status: 409, body: { error: 'market_closed' } } });
  const res = await tools.quote(ctx, { market: ADDR, side: 'SHORT', units: 2, taker: TAKER });
  assert.deepEqual([res.ok, (res as any).status], [false, 409]);
  assert.match((res as any).message, /HTTP 409 market_closed/);
});

test('non-JSON upstream, network failure and redirects map to errors', async () => {
  const html = await tools.runway(mock({ 'GET /v1/runway': { status: 502, text: '<html>bad gateway</html>' } }).ctx);
  assert.deepEqual([html.ok, (html as any).status], [false, 502]);
  const down = await tools.ledger(mock({}).ctx);
  assert.equal(down.ok, false);
  assert.match((down as any).message, /upstream request failed/);
  const redirect = await tools.ledger(mock({ 'GET /v1/books': { status: 302, headers: { location: 'http://evil.test' }, text: '' } }).ctx);
  assert.equal(redirect.ok, false);
  assert.match((redirect as any).message, /redirect/);
});

test('timeout is mapped to a clear error', async () => {
  const ctx: ToolContext = {
    baseUrl: 'http://api.test', timeoutMs: 20,
    fetch: (_u, init) => new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))),
  };
  const res = await tools.runway(ctx);
  assert.equal(res.ok, false);
  assert.match((res as any).message, /timed out/);
});

test('runway and ledger pass the API body through', async () => {
  const { ctx } = mock({ 'GET /v1/runway': { body: { totals: { hedgedPct: 10 } } }, 'GET /v1/books': { body: { revenueMicros: '30000' } } });
  const r = await tools.runway(ctx);
  assert.equal((r as any).data.runway.totals.hedgedPct, 10);
  const l = await tools.ledger(ctx);
  assert.equal((l as any).data.books.revenueMicros, '30000');
});

test('agent_decisions summarizes latest runs newest first', async () => {
  const runs = [
    { jobId: 'a', state: 'FILLED', decision: { side: 'SHORT', reason: 'r1', hcsTopicUrl: 'https://hashscan.io/testnet/topic/0.0.1' }, guardReason: null, fill: { hashscanUrl: 'u' } },
    { jobId: 'b', state: 'REJECTED', decision: null, guardReason: 'decision provider invalid or unavailable' },
  ];
  const { ctx } = mock({ 'GET /v1/proof/h100-7d': { body: { seriesId: 'h100-7d', mode: 'live', index: {}, hedgeRuns: runs, settlement: null } } });
  const res = await tools.agentDecisions(ctx, { seriesId: 'h100-7d' });
  const d = (res as any).data;
  assert.deepEqual(d.runs.map((r: any) => r.jobId), ['b', 'a']);
  assert.equal(d.runs[0].guardrail, 'decision provider invalid or unavailable');
  assert.equal(d.runs[1].guardrail, 'passed');
  assert.equal(d.runs[1].decision.hcsTopicUrl, 'https://hashscan.io/testnet/topic/0.0.1');
  const missing = await tools.agentDecisions(mock({ 'GET /v1/proof/nope': { status: 404, body: { error: 'proof_not_found' } } }).ctx, { seriesId: 'nope' });
  assert.equal((missing as any).status, 404);
});

const EXPOSURE = { id: 'gpu-bill', label: 'GPU bill', valueUsd: 2000, hurtsWhen: 'up', hedgeRatioPct: 50, kind: 'gpu' };

test('hedge_plan returns the 402 requirements verbatim and never pays', async () => {
  const header = Buffer.from(JSON.stringify({ accepts: [{ payTo: '0.0.9', amount: '20000' }] })).toString('base64');
  const { ctx, calls } = mock({ 'POST /v1/advise': { status: 402, headers: { 'payment-required': header }, body: { x402Version: 2, accepts: [{ payTo: '0.0.9' }] } } });
  const res = await tools.hedgePlan(ctx, { exposures: [EXPOSURE] });
  assert.equal(res.ok, false);
  assert.equal((res as any).status, 402);
  assert.match((res as any).message, /payment required: pay with an x402-capable wallet, see docs\/AGENTS\.md/);
  assert.equal((res as any).data.paymentRequiredHeader, header);
  assert.deepEqual((res as any).data.paymentRequirements, { x402Version: 2, accepts: [{ payTo: '0.0.9' }] });
  assert.equal(calls.length, 1);
});

test('hedge_plan returns advice on 200, surfaces disabled error, validates input', async () => {
  const ok = await tools.hedgePlan(mock({ 'POST /v1/advise': { body: { advice: [], notAdvice: 'x' } } }).ctx, { exposures: [EXPOSURE] });
  assert.ok(ok.ok);
  const off = await tools.hedgePlan(mock({ 'POST /v1/advise': { status: 503, body: { error: 'advisor_disabled' } } }).ctx, { exposures: [EXPOSURE] });
  assert.match((off as any).message, /HTTP 503 advisor_disabled/);
  const { ctx, calls } = mock({});
  for (const exposures of [[], undefined, Array(6).fill(EXPOSURE), [{ ...EXPOSURE, hurtsWhen: 'sideways' }], [{ ...EXPOSURE, extra: 1 }], [{ ...EXPOSURE, valueUsd: -1 }], [{ ...EXPOSURE, hedgeRatioPct: 101 }], ['x']]) {
    assert.equal((await tools.hedgePlan(ctx, { exposures })).ok, false);
  }
  assert.equal(calls.length, 0);
});
