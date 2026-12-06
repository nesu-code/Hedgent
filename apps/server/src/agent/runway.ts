/**
 * Read-only exposure + runway view: the declared profile joined with this
 * agent's hedge runs, per market kind. Everything is derived from local rows;
 * `scenario` is a labeled what-if and is never a realized result.
 */
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { latestAnchoredSnapshot } from '../benchmark/store.js';
import { topicLink, txLink } from '../chain/explorer.js';
import { isRecord } from '../lib/guards.js';
import { listMarkets, type MarketRecord } from '../market/store.js';
import { marketView, type MarketStatus } from '../market/routes.js';
import { bandWidthIndexPoints, exposureKey, exposureSide, loadExposures, scenario, targetUnits, type Exposure } from './exposure.js';
import { listActions } from './store.js';

export interface KindMarket {
  record: MarketRecord;
  status: MarketStatus;
  /** The market's `underlying.kind`; `polymarket:<slug>` for Polymarket odds. */
  kind: string | null;
}

export function listKindMarkets(db: DatabaseSync, now = Math.floor(Date.now() / 1000)): KindMarket[] {
  return listMarkets(db).map((record) => {
    const view = marketView(db, record, now);
    const u = view.underlying;
    // A Polymarket market is matched by its slug as well, so an exposure hedges only the market it is on.
    const kind = u && 'polymarket' in u && u.polymarket ? `${u.kind}:${u.polymarket.slug}` : u?.kind ?? null;
    return { record, status: view.status, kind };
  });
}

/** The soonest-expiring open market of a kind. */
export function openMarketOfKind(markets: KindMarket[], kind: string): KindMarket | null {
  return markets.filter((m) => m.kind === kind && m.status === 'open').sort((a, b) => a.record.expiry - b.record.expiry)[0] ?? null;
}

interface RunRow {
  job_id: string;
  series_id: string;
  state: string;
  side: string | null;
  reason: string | null;
  units: number | null;
  total_micros: number | null;
  tx_hash: string | null;
  decision_anchor_json: string | null;
  created_at: number;
}

function runsOf(db: DatabaseSync, seriesIds: string[]): RunRow[] {
  if (seriesIds.length === 0) return [];
  const marks = seriesIds.map(() => '?').join(',');
  return db
    .prepare(
      `SELECT job_id, series_id, state, side, reason, units, total_micros, tx_hash, decision_anchor_json, created_at
       FROM hedge_runs WHERE series_id IN (${marks}) ORDER BY created_at, rowid`
    )
    .all(...seriesIds) as unknown as RunRow[];
}

/** Units this agent has hedged (FILLED or SUBMITTED) on still-open markets of a kind. */
export function hedgedUnitsOpen(db: DatabaseSync, kind: string, markets: KindMarket[]): number {
  const open = markets.filter((m) => m.kind === kind && m.status === 'open').map((m) => m.record.seriesId);
  return runsOf(db, open)
    .filter((r) => r.state === 'FILLED' || r.state === 'SUBMITTED')
    .reduce((sum, r) => sum + Number(r.units ?? 0), 0);
}

function payoutMicros(resultJson: string | null): bigint {
  if (!resultJson) return 0n;
  try {
    const parsed: unknown = JSON.parse(resultJson);
    return isRecord(parsed) && typeof parsed.payoutMicros === 'string' && /^\d+$/.test(parsed.payoutMicros) ? BigInt(parsed.payoutMicros) : 0n;
  } catch {
    return 0n;
  }
}

function lastDecisionOf(runs: RunRow[]) {
  const run = [...runs].reverse().find((r) => r.side === 'LONG' || r.side === 'SHORT' || r.side === 'HOLD');
  if (!run) return null;
  let topicId: string | null = null;
  if (run.decision_anchor_json) {
    try {
      const parsed: unknown = JSON.parse(run.decision_anchor_json);
      if (isRecord(parsed) && typeof parsed.topicId === 'string') topicId = parsed.topicId;
    } catch {
      topicId = null;
    }
  }
  return {
    side: run.side as 'LONG' | 'SHORT' | 'HOLD',
    reason: run.reason ?? '',
    at: Number(run.created_at),
    hcsUrl: topicLink(topicId),
    txUrl: run.tx_hash ? txLink(run.tx_hash) : null,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function exposureView(db: DatabaseSync, e: Exposure, markets: KindMarket[]) {
  const key = exposureKey(e);
  const open = openMarketOfKind(markets, key);
  const kindSeries = markets.filter((m) => m.kind === key).map((m) => m.record.seriesId);
  const runs = runsOf(db, kindSeries);
  const filled = runs.filter((r) => r.state === 'FILLED' || r.state === 'SUBMITTED');
  const hedgedUnits = hedgedUnitsOpen(db, key, markets);
  const spentMicros = filled.reduce((sum, r) => sum + BigInt(r.total_micros ?? 0), 0n);

  const confirmed = listActions(db, runs.map((r) => `redeem:${r.job_id}`)).filter((a) => a.kind === 'redeem' && a.state === 'CONFIRMED');
  const paidOutMicros = confirmed.length > 0 ? confirmed.reduce((sum, a) => sum + payoutMicros(a.resultJson), 0n) : null;

  let target = 0;
  let what: ReturnType<typeof scenario> = null;
  if (open) {
    const lower = BigInt(open.record.lowerE6);
    const upper = BigInt(open.record.upperE6);
    target = targetUnits(e, bandWidthIndexPoints(lower, upper));
    const latest = latestAnchoredSnapshot(db, open.record.seriesId);
    // Without an anchored index the what-if starts from the 100 baseline.
    what = scenario(e, { lowerE6: lower, upperE6: upper, indexE6: latest ? BigInt(latest.indexE6) : 100_000_000n }, hedgedUnits);
  }
  return {
    id: e.id,
    label: e.label,
    valueUsd: e.valueUsd,
    hurtsWhen: e.hurtsWhen,
    hedgeRatioPct: e.hedgeRatioPct,
    kind: e.kind,
    ...(e.slug ? { slug: e.slug } : {}),
    side: exposureSide(e),
    market: open && { address: open.record.address, seriesId: open.record.seriesId, status: open.status },
    targetUnits: target,
    hedgedUnits,
    coveragePct: target > 0 ? round2((hedgedUnits / target) * 100) : 0,
    spentMicros: spentMicros.toString(),
    paidOutMicros: paidOutMicros === null ? null : paidOutMicros.toString(),
    lastDecision: lastDecisionOf(runs),
    scenario: what,
  };
}

export function runwayView(db: DatabaseSync, exposures: Exposure[] | null, now = Math.floor(Date.now() / 1000)) {
  if (!exposures) return { profile: { configured: false }, exposures: [], totals: { exposureUsd: 0, hedgedPct: 0, spentUsd: 0, paidOutUsd: null } };
  const markets = listKindMarkets(db, now);
  const views = exposures.map((e) => exposureView(db, e, markets));
  const exposureUsd = exposures.reduce((s, e) => s + e.valueUsd, 0);
  // Share of declared value actually covered: value x hedge ratio x capped coverage.
  const covered = views.reduce((s, v) => s + v.valueUsd * (v.hedgeRatioPct / 100) * Math.min(1, v.coveragePct / 100), 0);
  const paid = views.filter((v) => v.paidOutMicros !== null);
  return {
    profile: { configured: true },
    exposures: views,
    totals: {
      exposureUsd,
      hedgedPct: exposureUsd > 0 ? round2((covered / exposureUsd) * 100) : 0,
      spentUsd: views.reduce((s, v) => s + Number(v.spentMicros), 0) / 1e6,
      paidOutUsd: paid.length > 0 ? paid.reduce((s, v) => s + Number(v.paidOutMicros), 0) / 1e6 : null,
    },
  };
}

export function registerRunwayRoutes(app: Hono, db: DatabaseSync, env: NodeJS.ProcessEnv = process.env): void {
  app.get('/v1/runway', (c) => {
    let exposures: Exposure[] | null;
    try {
      exposures = loadExposures(env);
    } catch (err) {
      return c.json({ error: 'invalid_exposure_profile', detail: err instanceof Error ? err.message : 'invalid' }, 500);
    }
    return c.json(runwayView(db, exposures));
  });
}
