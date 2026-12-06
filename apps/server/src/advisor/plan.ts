/**
 * Hedge Advisor plan: deterministic. Sizing is the exposure module's
 * `targetUnits`, pricing is the maker's fair value plus its spread, and the
 * what-if is the runway `scenario`. Nothing here calls a model or signs a
 * quote; quotes are taker-bound and come from POST /v1/quotes.
 */
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { latestAnchoredSnapshot } from '../benchmark/store.js';
import { isRecord } from '../lib/guards.js';
import { marketView } from '../market/routes.js';
import { askMicros, fairMicros, MICROS_PER_UNIT } from '../market/pricing.js';
import { bandWidthIndexPoints, exposureKey, exposureSide, parseExposures, scenario, targetUnits, type Exposure, type Scenario } from '../agent/exposure.js';
import { listKindMarkets, openMarketOfKind } from '../agent/runway.js';

export const ADVISOR_MAX_EXPOSURES = 5;
/** Sanity ceiling so sizing stays inside safe-integer math. */
export const ADVISOR_MAX_VALUE_USD = 100_000_000;
export const VALID_FOR_SECONDS = 60;
export const NOT_ADVICE = 'Testnet demo, not financial advice';
export const MAX_RATIONALE_CHARS = 160;

export interface AdviceItem {
  exposureId: string;
  market: { address: string; seriesId: string; status: string } | null;
  side: 'LONG' | 'SHORT';
  claims: number;
  indicativePricePerClaimMicros: string;
  indicativeCostMicros: string;
  maxPayoutMicros: string;
  coverage: string;
  scenario: Scenario | null;
  rationale: string;
}

/** Strict request: exactly {exposures: 1..5 validated exposures}. Throws a short message. */
export function parseAdviceRequest(raw: unknown): Exposure[] {
  if (!isRecord(raw)) throw new Error('body must be a JSON object');
  const extra = Object.keys(raw).filter((k) => k !== 'exposures');
  if (extra.length > 0) throw new Error(`unknown keys: ${extra.slice(0, 5).join(',')}`);
  if (!Array.isArray(raw.exposures) || raw.exposures.length < 1 || raw.exposures.length > ADVISOR_MAX_EXPOSURES) {
    throw new Error(`exposures must be an array of 1..${ADVISOR_MAX_EXPOSURES} entries`);
  }
  const exposures = parseExposures(raw.exposures);
  exposures.forEach((e, i) => {
    if (e.valueUsd > ADVISOR_MAX_VALUE_USD) throw new Error(`exposures[${i}]: valueUsd must be at most ${ADVISOR_MAX_VALUE_USD}`);
  });
  return exposures;
}

/** Stable identity of a validated request: field order is fixed, so equal inputs hash equally. */
export function requestHash(exposures: Exposure[]): string {
  const canonical = exposures.map((e) => [e.id, e.label, e.valueUsd, e.hurtsWhen, e.hedgeRatioPct, e.kind, ...(e.slug ? [e.slug] : [])]);
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

const usd = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

/** Deterministic one-liner; also the fallback whenever the model is unavailable or invalid. */
export function templateRationale(e: Exposure, item: Pick<AdviceItem, 'side' | 'claims' | 'market'>): string {
  if (!item.market) return `No open ${e.kind} market with a live index right now, so there is nothing to hedge with yet.`.slice(0, MAX_RATIONALE_CHARS);
  if (item.claims === 0) return `At $${usd(e.valueUsd)} and ${e.hedgeRatioPct}% this is under one whole claim; raise the value or ratio.`.slice(0, MAX_RATIONALE_CHARS);
  const moves = e.hurtsWhen === 'up' ? 'rises' : 'falls';
  return `${item.side} claims pay more when the ${e.kind} index ${moves}; ${item.claims} of them hedge ${e.hedgeRatioPct}% of $${usd(e.valueUsd)}.`.slice(0, MAX_RATIONALE_CHARS);
}

/** Display bounds of the covered band, in the market's own price units when it has one. */
function coverageText(view: ReturnType<typeof marketView>): string {
  const price = view.underlying?.price;
  if (price) {
    const [lo, hi] = [price.lower, price.upper].map((v) => v.toFixed(price.decimals));
    if (price.unit === 'IDR per USD') return `covers moves between Rp ${Number(lo).toLocaleString('en-US')} and Rp ${Number(hi).toLocaleString('en-US')} per USD`;
    return price.unit === 'USD' || price.unit === '$/GPU-hour' ? `covers moves between $${lo} and $${hi}` : `covers moves between ${lo} and ${hi} ${price.unit}`;
  }
  return `covers index moves between ${(Number(view.lowerE6) / 1e6).toFixed(2)} and ${(Number(view.upperE6) / 1e6).toFixed(2)} (index points, 100 = baseline)`;
}

export function buildPlan(db: DatabaseSync, exposures: Exposure[], spreadBps: bigint, now = Math.floor(Date.now() / 1000)): AdviceItem[] {
  const markets = listKindMarkets(db, now);
  return exposures.map((e) => {
    const side = exposureSide(e);
    const open = openMarketOfKind(markets, exposureKey(e));
    const index = open ? latestAnchoredSnapshot(db, open.record.seriesId) : null;
    const base = { exposureId: e.id, side, scenario: null as Scenario | null };
    const none = (coverage: string): AdviceItem => {
      const item = { ...base, market: null, claims: 0, indicativePricePerClaimMicros: '0', indicativeCostMicros: '0', maxPayoutMicros: '0', coverage, rationale: '' };
      return { ...item, rationale: templateRationale(e, item) };
    };
    if (!open) return none(`no open ${e.kind} market`);
    if (!index) return none(`no anchored index yet for the open ${e.kind} market`);

    const lower = BigInt(open.record.lowerE6);
    const upper = BigInt(open.record.upperE6);
    const view = marketView(db, open.record, now);
    const claims = targetUnits(e, bandWidthIndexPoints(lower, upper));
    const price = askMicros(fairMicros(side, BigInt(index.indexE6), lower, upper), spreadBps);
    const item = {
      ...base,
      market: { address: open.record.address, seriesId: open.record.seriesId, status: open.status },
      claims,
      indicativePricePerClaimMicros: price.toString(),
      indicativeCostMicros: (BigInt(claims) * price).toString(),
      maxPayoutMicros: (BigInt(claims) * MICROS_PER_UNIT).toString(),
      coverage: coverageText(view),
      scenario: scenario(e, { lowerE6: lower, upperE6: upper, indexE6: BigInt(index.indexE6) }, claims),
      rationale: '',
    };
    return { ...item, rationale: templateRationale(e, item) };
  });
}
