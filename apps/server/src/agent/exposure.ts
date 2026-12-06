/**
 * Exposure profile: the operator-declared costs and assets the agent manages,
 * plus the pure sizing and what-if math. The profile is DECLARED, not read
 * from any wallet, so every number here is only as true as the file.
 *
 * Sizing: a claim pays $1 across the whole band, i.e. 1/width per index point
 * (index is 100 at the baseline, so one point is 1% of the baseline). Covering
 * `valueUsd * hedgeRatioPct%` against a 1% move therefore needs
 *
 *   targetUnits = floor(valueUsd * hedgeRatioPct/100 * bandWidthIndexPoints/100)
 *
 * (band 75-125 => width 50 => 0.5 claim per $1 hedged). Limit: this only
 * covers moves INSIDE the band; beyond either edge the claim stops paying.
 */
import { readFileSync } from 'node:fs';
import { resolveExposuresPath } from '../config.js';
import { isRecord } from '../lib/guards.js';
import { isPolymarketSlug } from '../benchmark/polymarket.js';
import { longPayoutMicros, MICROS_PER_UNIT } from '../market/pricing.js';

export interface Exposure {
  id: string;
  label: string;
  valueUsd: number;
  hurtsWhen: 'up' | 'down';
  hedgeRatioPct: number;
  /** A market's `underlying.kind` as served by /v1/markets. */
  kind: string;
  /**
   * Only for kind `polymarket`: the Polymarket market slug the exposure is on. Many Polymarket markets can
   * be open at once, so the slug (not the kind alone) says which one hedges this position.
   */
  slug?: string;
}

export type ExposureSide = 'LONG' | 'SHORT';

const KEYS = ['id', 'label', 'valueUsd', 'hurtsWhen', 'hedgeRatioPct', 'kind', 'slug'];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const KIND_RE = /^[a-z0-9-]{1,32}$/;

function text(value: unknown, name: string, max: number): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max) throw new Error(`${name} must be a non-empty string up to ${max} chars`);
  return value;
}

/** Strict validation; throws with the offending index on any deviation. */
export function parseExposures(raw: unknown): Exposure[] {
  if (!Array.isArray(raw)) throw new Error('exposure profile must be a JSON array');
  const seen = new Set<string>();
  return raw.map((item, i) => {
    try {
      if (!isRecord(item)) throw new Error('entry must be an object');
      const extra = Object.keys(item).filter((k) => !KEYS.includes(k));
      if (extra.length > 0) throw new Error(`unknown keys: ${extra.join(',')}`);
      const id = text(item.id, 'id', 64);
      if (!ID_RE.test(id)) throw new Error('id must match [A-Za-z0-9_-]');
      if (seen.has(id)) throw new Error(`duplicate id ${id}`);
      seen.add(id);
      const kind = text(item.kind, 'kind', 32);
      if (!KIND_RE.test(kind)) throw new Error('kind must be a market underlying kind');
      const { valueUsd, hedgeRatioPct, hurtsWhen } = item;
      if (typeof valueUsd !== 'number' || !Number.isFinite(valueUsd) || valueUsd <= 0) throw new Error('valueUsd must be a finite number > 0');
      if (typeof hedgeRatioPct !== 'number' || !Number.isFinite(hedgeRatioPct) || hedgeRatioPct < 1 || hedgeRatioPct > 100) throw new Error('hedgeRatioPct must be 1..100');
      if (hurtsWhen !== 'up' && hurtsWhen !== 'down') throw new Error('hurtsWhen must be "up" or "down"');
      if (kind === 'polymarket') {
        if (!isPolymarketSlug(item.slug)) throw new Error('kind polymarket needs "slug", the Polymarket market slug');
      } else if ('slug' in item) {
        throw new Error('slug is only for kind polymarket');
      }
      return { id, label: text(item.label, 'label', 120), valueUsd, hurtsWhen, hedgeRatioPct, kind, ...(kind === 'polymarket' ? { slug: item.slug as string } : {}) };
    } catch (err) {
      throw new Error(`exposures[${i}]: ${err instanceof Error ? err.message : 'invalid'}`);
    }
  });
}

/** What a market of this exposure is matched on: its kind, plus the slug for Polymarket odds. */
export const exposureKey = (e: Pick<Exposure, 'kind' | 'slug'>): string => (e.slug ? `${e.kind}:${e.slug}` : e.kind);

/** null = not configured (no file). An unreadable or invalid file throws. */
export function loadExposures(env: NodeJS.ProcessEnv = process.env): Exposure[] | null {
  let rawText: string;
  try {
    rawText = readFileSync(resolveExposuresPath(env), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  return parseExposures(JSON.parse(rawText));
}

/** A cost that rises with the index is hedged LONG; an asset that falls with it, SHORT. */
export function exposureSide(e: Pick<Exposure, 'hurtsWhen'>): ExposureSide {
  return e.hurtsWhen === 'up' ? 'LONG' : 'SHORT';
}

export function bandWidthIndexPoints(lowerE6: bigint, upperE6: bigint): number {
  return Number(upperE6 - lowerE6) / 1e6;
}

export function targetUnits(e: Pick<Exposure, 'valueUsd' | 'hedgeRatioPct'>, widthPoints: number): number {
  return Math.floor((e.valueUsd * e.hedgeRatioPct * widthPoints) / 10_000);
}

export function remainingUnits(target: number, hedged: number): number {
  return Math.max(0, target - hedged);
}

export interface Scenario {
  label: 'Simulation, not a result';
  shiftPct: number;
  exposureChangeUsd: number;
  hedgePayoutUsd: number;
  netUsd: number;
}

export const SCENARIO_SHIFT_POINTS = 10;

/**
 * What-if only: move the index 10 points (10% of the baseline) from where it
 * stands, in the direction that hurts the exposure (signed shiftPct). The
 * exposure loses valueUsd * 10%; the hedge gains the change in the same
 * linear-clamped payout the contract settles with. Never a realized result.
 */
export function scenario(
  e: Pick<Exposure, 'valueUsd' | 'hurtsWhen'>,
  band: { lowerE6: bigint; upperE6: bigint; indexE6: bigint },
  hedgedUnits: number
): Scenario | null {
  if (hedgedUnits <= 0) return null;
  const shiftPct = e.hurtsWhen === 'up' ? SCENARIO_SHIFT_POINTS : -SCENARIO_SHIFT_POINTS;
  const shifted = band.indexE6 + BigInt(shiftPct) * 1_000_000n;
  const before = longPayoutMicros(band.indexE6, band.lowerE6, band.upperE6);
  const after = longPayoutMicros(shifted, band.lowerE6, band.upperE6);
  // SHORT pays the complement of LONG, so its change is the negated LONG change.
  const claimChange = e.hurtsWhen === 'up' ? after - before : before - after;
  const hedgePayoutUsd = (Number(claimChange) * hedgedUnits) / Number(MICROS_PER_UNIT);
  const exposureChangeUsd = -e.valueUsd * (SCENARIO_SHIFT_POINTS / 100);
  return { label: 'Simulation, not a result', shiftPct, exposureChangeUsd, hedgePayoutUsd, netUsd: exposureChangeUsd + hedgePayoutUsd };
}
