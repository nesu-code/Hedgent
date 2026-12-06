/**
 * Read-only perp positioning for the AI hedger, from Hyperliquid's public info API (no key).
 * It is context for the model's prompt only: it never feeds a settlement price, a quote or a
 * sizing decision. Any failure (timeout, HTTP error, bad shape, unlisted coin) yields null, so a
 * hedge cycle is never blocked or failed by this module.
 */
import { UNDERLYINGS, isUnderlyingKind } from '../benchmark/underlyings.js';
import { isRecord } from '../lib/guards.js';

const URL = 'https://api.hyperliquid.xyz/info';
const TIMEOUT_MS = 4_000;
const CACHE_MS = 60_000;
const HOURS_PER_YEAR = 24 * 365;

export interface PerpContext {
  coin: string;
  /** Funding rate per hour as a fraction (0.0000130 = 0.0013%/h). Positive: longs pay shorts. */
  fundingPerHour: number;
  fundingPctPerHour: number;
  fundingPctAnnualised: number;
  /** Open interest in USD notional: openInterest (coin units) * markPx. */
  openInterestUsd: number;
  /** (markPx - oraclePx) / oraclePx, in percent. */
  markOracleGapPct: number;
}

/** Hyperliquid coin for a manifest underlying; null for kinds it does not list (usdt, polymarket). */
export function perpCoinFor(underlying: string | undefined): string | null {
  return underlying && isUnderlyingKind(underlying) ? (UNDERLYINGS[underlying] as { hyperliquid?: string }).hyperliquid ?? null : null;
}

const num = (v: unknown): number => {
  const n = typeof v === 'string' ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw new Error('not a finite number');
  return n;
};

/** Pure: pick one coin out of a metaAndAssetCtxs response. Throws on any malformed or missing piece. */
export function parsePerpContext(body: unknown, coin: string): PerpContext {
  if (!Array.isArray(body) || body.length < 2 || !isRecord(body[0]) || !Array.isArray(body[0].universe) || !Array.isArray(body[1])) {
    throw new Error('unexpected metaAndAssetCtxs shape');
  }
  const i = body[0].universe.findIndex((u: unknown) => isRecord(u) && u.name === coin);
  const ctx: unknown = body[1][i];
  if (i < 0 || !isRecord(ctx)) throw new Error(`no ${coin} perp`);
  const funding = num(ctx.funding);
  const markPx = num(ctx.markPx);
  const oraclePx = num(ctx.oraclePx);
  if (!(markPx > 0) || !(oraclePx > 0)) throw new Error('non-positive price');
  return {
    coin,
    fundingPerHour: funding,
    fundingPctPerHour: funding * 100,
    fundingPctAnnualised: funding * HOURS_PER_YEAR * 100,
    openInterestUsd: num(ctx.openInterest) * markPx,
    markOracleGapPct: ((markPx - oraclePx) / oraclePx) * 100,
  };
}

let cache: { at: number; body: unknown } | null = null;

/** Test hook. */
export function resetPerpCache(): void {
  cache = null;
}

/** Funding, open interest and mark/oracle gap for one coin; cached 60s (one request serves every coin); null on any failure. */
export async function fetchPerpContext(
  coin: string | null,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<PerpContext | null> {
  if (!coin) return null;
  try {
    if (!cache || now() - cache.at >= CACHE_MS) {
      const res = await fetcher(URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      });
      if (!res.ok) return null;
      cache = { at: now(), body: await res.json() };
    }
    return parsePerpContext(cache.body, coin);
  } catch {
    return null;
  }
}

const signed = (v: number, digits: number) => `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`;

function usd(v: number): string {
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

/** One plain-text line for the model prompt. */
export function describePerp(p: PerpContext): string {
  const payer = p.fundingPerHour === 0 ? 'funding is flat' : p.fundingPerHour > 0 ? 'longs pay shorts' : 'shorts pay longs';
  return `Perp positioning (Hyperliquid ${p.coin}): funding ${signed(p.fundingPctPerHour, 4)}%/h (${signed(p.fundingPctAnnualised, 1)}% annualised, ${payer}), open interest ${usd(p.openInterestUsd)}, mark vs oracle ${signed(p.markOracleGapPct, 3)}%. Context only, not a settlement input.`;
}
