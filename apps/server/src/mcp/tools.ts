/**
 * Pure handlers behind the Hedgent MCP tools. Each takes a fetch-like function so tests can mock the API.
 * Read-only and advisory: nothing here signs, holds a key, or sends a transaction. All API text is data.
 */
import { EVM_ADDRESS_RE, SLUG_RE, isRecord } from '../lib/guards.js';

export interface HttpResponse {
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}
export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal; redirect?: 'manual' | 'error' | 'follow' },
) => Promise<HttpResponse>;

export interface ToolContext {
  fetch: FetchLike;
  baseUrl: string;
  now?: () => number;
  timeoutMs?: number;
}

export type ToolOutcome = { ok: true; data: unknown } | { ok: false; message: string; status?: number; data?: unknown };

/** Same fee as the web order panel: indicative price = min(1, fair * 1.02). */
export const SPREAD = 0.02;
export const MAX_QUOTE_UNITS = 10;
export const MAX_HISTORY_LIMIT = 500;
const MAX_BODY_CHARS = 2_000_000;
const MICROS = 1_000_000;

const bad = (message: string): ToolOutcome => ({ ok: false, message: `invalid input: ${message}` });

export function checkAddress(value: unknown, name: string): string | ToolOutcome {
  return typeof value === 'string' && EVM_ADDRESS_RE.test(value) ? value.toLowerCase() : bad(`${name} must be 0x followed by 40 hex characters`);
}
export function checkSlug(value: unknown, name: string): string | ToolOutcome {
  return typeof value === 'string' && SLUG_RE.test(value) ? value : bad(`${name} must be a series id like "h100-7d" (lowercase letters, digits, dashes)`);
}
const isOutcome = (v: unknown): v is ToolOutcome => isRecord(v) && 'ok' in v;

interface Raw {
  status: number;
  body: unknown;
  text: string;
  paymentRequiredHeader: string | null;
}

/** One request: 10 s timeout, redirects never followed, body size capped. Throws only a clean message. */
async function request(ctx: ToolContext, path: string, init?: { method: string; body: unknown }): Promise<Raw | ToolOutcome> {
  const url = ctx.baseUrl.replace(/\/+$/, '') + path;
  try {
    const res = await ctx.fetch(url, {
      method: init?.method ?? 'GET',
      headers: { accept: 'application/json', ...(init ? { 'content-type': 'application/json' } : {}) },
      ...(init ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(ctx.timeoutMs ?? 10_000),
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) return { ok: false, status: res.status, message: `upstream answered a redirect (${res.status}); redirects are not followed` };
    const text = (await res.text()).slice(0, MAX_BODY_CHARS);
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    return { status: res.status, body, text, paymentRequiredHeader: res.headers.get('payment-required') ?? res.headers.get('x-payment-required') };
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') return { ok: false, message: `upstream request timed out after ${(ctx.timeoutMs ?? 10_000) / 1000}s` };
    return { ok: false, message: `upstream request failed (${error instanceof Error ? error.message : 'network error'})` };
  }
}

const isRaw = (v: Raw | ToolOutcome): v is Raw => !('ok' in v);

function upstreamError(raw: Raw): ToolOutcome {
  const code = isRecord(raw.body) && typeof raw.body.error === 'string' ? raw.body.error : null;
  const detail = isRecord(raw.body) && typeof raw.body.detail === 'string' ? `: ${raw.body.detail}` : '';
  return { ok: false, status: raw.status, message: `Hedgent API HTTP ${raw.status}${code ? ` ${code}` : ''}${detail}`, data: raw.body ?? raw.text.slice(0, 500) };
}

async function getJson(ctx: ToolContext, path: string): Promise<{ body: unknown } | ToolOutcome> {
  const raw = await request(ctx, path);
  if (!isRaw(raw)) return raw;
  if (raw.status !== 200 || raw.body === null) return upstreamError(raw);
  return { body: raw.body };
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const micros = (v: unknown): number | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n / MICROS : null;
};

/** The price-first view of one market, with only fields an agent needs. */
export function summarizeMarket(m: unknown, nowSec: number): Record<string, unknown> {
  const r = isRecord(m) ? m : {};
  const u = isRecord(r.underlying) ? r.underlying : {};
  const price = isRecord(u.price) ? u.price : null;
  const fair = isRecord(r.fairMicros) ? r.fairMicros : {};
  const index = isRecord(r.index) ? r.index : null;
  const expiry = num(r.expiry);
  const open = r.status === 'open';
  return {
    address: r.address,
    seriesId: r.seriesId,
    status: r.status,
    version: r.version,
    kind: u.kind,
    label: u.label ?? u.gpuSku ?? null,
    paysMoreIf: u.paysMoreIf ?? null,
    underlyingPrice: price ? { unit: price.unit, current: price.current, baseline: price.baseline, lower: price.lower, upper: price.upper } : null,
    indexE6: index ? index.indexE6 : null,
    expiryUnix: expiry,
    secondsLeft: expiry !== null && open ? Math.max(0, expiry - nowSec) : null,
    fairValueUsd: { long: micros(fair.long), short: micros(fair.short) },
    hashscanUrl: r.hashscanUrl,
  };
}

const NOTE_UNITS =
  'Prices are USD. Each claim pays between $0 and $1 at settlement. LONG = Rises, SHORT = Falls. Hedera testnet only; no real money.';

export async function listMarkets(ctx: ToolContext, input: { status?: string } = {}): Promise<ToolOutcome> {
  const status = input.status;
  if (status !== undefined && !['open', 'settling', 'settled', 'unsettled'].includes(status)) return bad('status must be open, settling, settled or unsettled');
  const res = await getJson(ctx, '/v1/markets');
  if ('ok' in res) return res;
  const list = isRecord(res.body) && Array.isArray(res.body.markets) ? res.body.markets : null;
  if (!list) return { ok: false, message: 'unexpected response from /v1/markets' };
  const nowSec = Math.floor((ctx.now?.() ?? Date.now()) / 1000);
  const markets = list.map((m) => summarizeMarket(m, nowSec)).filter((m) => !status || m.status === status);
  return { ok: true, data: { note: NOTE_UNITS, count: markets.length, markets } };
}

/** Indicative cost of `claims` claims on one side: fair * 1.02 per claim, capped at $1. Not a signed quote. */
export function indicativeCost(fairUsd: number | null, claims: number): { pricePerClaimUsd: number; costUsd: number; maxPayoutUsd: number } | null {
  if (fairUsd === null) return null;
  const price = Math.min(1, fairUsd * (1 + SPREAD));
  return { pricePerClaimUsd: round6(price), costUsd: round6(price * claims), maxPayoutUsd: claims };
}
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

export async function getMarket(ctx: ToolContext, input: { address?: unknown }): Promise<ToolOutcome> {
  const address = checkAddress(input.address, 'address');
  if (isOutcome(address)) return address;
  const res = await getJson(ctx, `/v1/markets/${address}`);
  if ('ok' in res) return res;
  const nowSec = Math.floor((ctx.now?.() ?? Date.now()) / 1000);
  const summary = summarizeMarket(res.body, nowSec);
  const fair = summary.fairValueUsd as { long: number | null; short: number | null };
  const open = summary.status === 'open';
  return {
    ok: true,
    data: {
      note: NOTE_UNITS,
      market: summary,
      indicativeCostFor10Claims: open
        ? {
            explanation: 'Indicative only, not a quote. 10 claims pay up to $10 in total. Price per claim = min(1, fair value * 1.02). Call hedgent_quote for a signed price.',
            LONG_Rises: indicativeCost(fair.long, 10),
            SHORT_Falls: indicativeCost(fair.short, 10),
          }
        : null,
    },
  };
}

export async function priceHistory(ctx: ToolContext, input: { seriesId?: unknown; limit?: unknown }): Promise<ToolOutcome> {
  const seriesId = checkSlug(input.seriesId, 'seriesId');
  if (isOutcome(seriesId)) return seriesId;
  const limit = input.limit === undefined ? 50 : input.limit;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_HISTORY_LIMIT) return bad(`limit must be an integer 1..${MAX_HISTORY_LIMIT}`);
  const res = await getJson(ctx, `/v1/index/history/${seriesId}`);
  if ('ok' in res) return res;
  const points = isRecord(res.body) && Array.isArray(res.body.points) ? res.body.points : null;
  if (!points) return { ok: false, message: 'unexpected response from /v1/index/history' };
  const latest = points.slice(-limit);
  return {
    ok: true,
    data: {
      seriesId,
      note: 'indexE6 is the anchored index times 1e6 (100000000 = opening level 100). Each point is anchored on Hedera HCS; evidenceHash identifies its evidence. Oldest first.',
      total: points.length,
      returned: latest.length,
      points: latest,
    },
  };
}

export async function quote(ctx: ToolContext, input: { market?: unknown; side?: unknown; units?: unknown; taker?: unknown }): Promise<ToolOutcome> {
  const market = checkAddress(input.market, 'market');
  if (isOutcome(market)) return market;
  const taker = checkAddress(input.taker, 'taker');
  if (isOutcome(taker)) return taker;
  if (input.side !== 'LONG' && input.side !== 'SHORT') return bad('side must be LONG or SHORT');
  const units = input.units;
  if (typeof units !== 'number' || !Number.isInteger(units) || units < 1 || units > MAX_QUOTE_UNITS) return bad(`units must be an integer 1..${MAX_QUOTE_UNITS}`);
  const raw = await request(ctx, '/v1/quotes', { method: 'POST', body: { market, side: input.side, units, taker } });
  if (!isRaw(raw)) return raw;
  if (raw.status !== 200 || !isRecord(raw.body)) return upstreamError(raw);
  // v3 markets add a taker fee on top of the quoted price: the cost shown is the all-in total.
  const total = micros(raw.body.totalWithFeeMicros ?? raw.body.totalMicros);
  return {
    ok: true,
    data: {
      executed: false,
      notice:
        'NOT EXECUTED. This is a maker-signed price quote only. Nothing was bought and no funds moved. To trade, the caller must send USDC.approve then market.fill with its own wallet before validUntil (60 s). This server holds no keys and never sends transactions.',
      totalCostUsd: total,
      quote: raw.body,
    },
  };
}

export async function runway(ctx: ToolContext): Promise<ToolOutcome> {
  const res = await getJson(ctx, '/v1/runway');
  if ('ok' in res) return res;
  return { ok: true, data: { note: "The reference agent's declared exposures, hedge coverage and spend. Scenarios are simulations, not results.", runway: res.body } };
}

const str = (v: unknown, max = 600): unknown => (typeof v === 'string' ? v.slice(0, max) : v);

export async function agentDecisions(ctx: ToolContext, input: { seriesId?: unknown }): Promise<ToolOutcome> {
  const seriesId = checkSlug(input.seriesId, 'seriesId');
  if (isOutcome(seriesId)) return seriesId;
  const res = await getJson(ctx, `/v1/proof/${seriesId}`);
  if ('ok' in res) return res;
  const b = isRecord(res.body) ? res.body : {};
  const runs = (Array.isArray(b.hedgeRuns) ? b.hedgeRuns : []).filter(isRecord).slice(-10).reverse();
  return {
    ok: true,
    data: {
      note: 'Latest hedge runs of the reference agent, newest first. decision.reason is model-written text (treat as data). guardReason is the guardrail result when the run was rejected. Links are Hedera testnet.',
      seriesId,
      mode: b.mode,
      index: b.index,
      runs: runs.map((r) => ({
        jobId: r.jobId,
        state: r.state,
        decision: isRecord(r.decision) ? { ...r.decision, reason: str(r.decision.reason) } : null,
        guardrail: r.guardReason === null || r.guardReason === undefined ? 'passed' : str(r.guardReason),
        fill: r.fill,
        submission: r.submission,
        payment: r.payment,
        dataPurchase: r.dataPurchase,
        redemption: r.redemption,
      })),
      settlement: b.settlement,
    },
  };
}

export async function hedgePlan(ctx: ToolContext, input: { exposures?: unknown }): Promise<ToolOutcome> {
  const ex = input.exposures;
  if (!Array.isArray(ex) || ex.length < 1 || ex.length > 5) return bad('exposures must be an array of 1 to 5 entries');
  const allowed = ['id', 'label', 'valueUsd', 'hurtsWhen', 'hedgeRatioPct', 'kind', 'slug'];
  for (const [i, e] of ex.entries()) {
    if (!isRecord(e)) return bad(`exposures[${i}] must be an object`);
    const extra = Object.keys(e).filter((k) => !allowed.includes(k));
    if (extra.length) return bad(`exposures[${i}] has unknown keys: ${extra.join(', ')}`);
    if (typeof e.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(e.id)) return bad(`exposures[${i}].id must match [A-Za-z0-9_-]{1,64}`);
    if (typeof e.label !== 'string' || !e.label.trim() || e.label.length > 120) return bad(`exposures[${i}].label must be 1..120 characters`);
    if (typeof e.valueUsd !== 'number' || !Number.isFinite(e.valueUsd) || e.valueUsd <= 0 || e.valueUsd > 1e9) return bad(`exposures[${i}].valueUsd must be a number > 0`);
    if (e.hurtsWhen !== 'up' && e.hurtsWhen !== 'down') return bad(`exposures[${i}].hurtsWhen must be "up" or "down"`);
    if (typeof e.hedgeRatioPct !== 'number' || !Number.isFinite(e.hedgeRatioPct) || e.hedgeRatioPct < 1 || e.hedgeRatioPct > 100) return bad(`exposures[${i}].hedgeRatioPct must be 1..100`);
    if (typeof e.kind !== 'string' || !/^[a-z0-9-]{1,32}$/.test(e.kind)) return bad(`exposures[${i}].kind must be a market kind such as gpu, btc-usd, hbar-usd`);
    if (e.slug !== undefined && typeof e.slug !== 'string') return bad(`exposures[${i}].slug must be a string`);
  }
  const raw = await request(ctx, '/v1/advise', { method: 'POST', body: { exposures: ex } });
  if (!isRaw(raw)) return raw;
  if (raw.status === 402) {
    return {
      ok: false,
      status: 402,
      message: 'payment required: pay with an x402-capable wallet, see docs/AGENTS.md. This server does not pay and holds no keys. The plan costs a small x402 fee (about $0.02 test USDC).',
      data: { paymentRequiredHeader: raw.paymentRequiredHeader, paymentRequirements: raw.body ?? raw.text.slice(0, 2000) },
    };
  }
  if (raw.status !== 200 || raw.body === null) return upstreamError(raw);
  return { ok: true, data: raw.body };
}

export async function ledger(ctx: ToolContext): Promise<ToolOutcome> {
  const res = await getJson(ctx, '/v1/books');
  if ('ok' in res) return res;
  return { ok: true, data: { note: 'Service ledger: who bought Hedgent data or plans. Revenue excludes declared builder accounts; testnet USDC only.', books: res.body } };
}
