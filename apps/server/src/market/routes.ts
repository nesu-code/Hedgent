/**
 * Public market discovery. Everything here is read-only and served from the
 * registry plus anchored benchmark data — no chain calls, no keys.
 */
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { latestAnchoredSnapshot, readManifest } from '../benchmark/store.js';
import { llmPercentOf, underlyingLabel, underlyingUnits } from '../benchmark/index.js';
import { POLYMARKET_SPEC, UNDERLYINGS, type UnderlyingKind } from '../benchmark/underlyings.js';
import { readAction } from '../agent/store.js';
import { contractLink } from '../chain/explorer.js';
import { EVM_ADDRESS_RE, isRecord } from '../lib/guards.js';
import { fairMicros } from './pricing.js';
import { GPU_PRICE_LABEL, priceInfo } from './price.js';
import { listMarkets, readMarket, type MarketRecord } from './store.js';

export type MarketStatus = 'open' | 'settling' | 'settled' | 'unsettled';

function settledPayouts(db: DatabaseSync, seriesId: string): { longMicros: string; shortMicros: string } | null {
  // A v3 market voided after a missed deadline pays the even split; its action lives under `void:`.
  const action = [readAction(db, `settle:${seriesId}`), readAction(db, `void:${seriesId}`)]
    .find((a) => a?.state === 'CONFIRMED' && a.resultJson);
  if (!action?.resultJson) return null;
  const result: unknown = JSON.parse(action.resultJson);
  if (!isRecord(result) || typeof result.longMicros !== 'string' || typeof result.shortMicros !== 'string') return null;
  return { longMicros: result.longMicros, shortMicros: result.shortMicros };
}

function statusOf(m: MarketRecord, settled: boolean, now: number): MarketStatus {
  if (settled) return 'settled';
  if (now < m.expiry) return 'open';
  return now <= m.settlementDeadline ? 'settling' : 'unsettled';
}

export function marketView(db: DatabaseSync, m: MarketRecord, now = Math.floor(Date.now() / 1000)) {
  const payouts = settledPayouts(db, m.seriesId);
  const latest = latestAnchoredSnapshot(db, m.seriesId);
  const manifest = readManifest(db, m.seriesId);
  const [lower, upper] = [BigInt(m.lowerE6), BigInt(m.upperE6)];
  return {
    ...m,
    status: statusOf(m, payouts !== null, now),
    hashscanUrl: contractLink(m.address),
    index: latest && {
      indexE6: latest.indexE6,
      observedAt: latest.observedAt,
      mode: latest.mode,
      evidenceHash: latest.evidenceHash,
    },
    // Payout per claim if the market settled at the latest anchored index.
    fairMicros: latest && {
      long: fairMicros('LONG', BigInt(latest.indexE6), lower, upper).toString(),
      short: fairMicros('SHORT', BigInt(latest.indexE6), lower, upper).toString(),
    },
    payouts,
    voided: readAction(db, `void:${m.seriesId}`)?.state === 'CONFIRMED',
    // What the index measures, so traders know what they are pricing.
    underlying: manifest && (manifest.v === 3
      ? {
        kind: manifest.underlying,
        mode: manifest.mode,
        priceSku: manifest.gpuSku,
        priceSource: manifest.gpuSource,
        priceUnits: underlyingUnits(manifest),
        baselinePriceMicros: manifest.baselineGpuHourlyMicros,
        // Plain language for the UI, from the registry (or the frozen Polymarket block).
        label: underlyingLabel(manifest),
        paysMoreIf: manifest.polymarket ? POLYMARKET_SPEC.paysMoreIf : UNDERLYINGS[manifest.underlying as UnderlyingKind].paysMoreIf,
        basisRisk: manifest.polymarket ? POLYMARKET_SPEC.basisRisk : UNDERLYINGS[manifest.underlying as UnderlyingKind].basisRisk,
        ...(manifest.polymarket ? { polymarket: manifest.polymarket } : {}),
        // Binary-style market: index 100 is the strike, so the UI asks "above $X?" and says Yes/No.
        ...(manifest.threshold ? { threshold: { strikeMicros: manifest.threshold.strikeMicros } } : {}),
        price: priceInfo(manifest.underlying!, underlyingLabel(manifest), manifest.baselineGpuHourlyMicros, latest?.indexE6 ?? null, m.lowerE6, m.upperE6),
      }
      : {
        kind: llmPercentOf(manifest) === 0 ? 'gpu' : 'ai-cost-blend',
        mode: manifest.mode,
        llmPercent: llmPercentOf(manifest),
        gpuSku: manifest.gpuSku,
        gpuSource: manifest.gpuSource,
        modelSku: manifest.modelSku,
        llmSource: manifest.llmSource,
        baselineGpuHourlyMicros: manifest.baselineGpuHourlyMicros,
        // Only a pure GPU series is one price; a blend of two prices stays index-only.
        price: llmPercentOf(manifest) === 0
          ? priceInfo('gpu', GPU_PRICE_LABEL.label, manifest.baselineGpuHourlyMicros, latest?.indexE6 ?? null, m.lowerE6, m.upperE6)
          : null,
      }),
  };
}

export function registerMarketRoutes(app: Hono, db: DatabaseSync): void {
  // One market whose manifest this build cannot read (for example a newer asset kind created by another
  // checkout sharing the database) must not take the whole list down: skip it and say so in the log.
  app.get('/v1/markets', (c) => {
    const markets: ReturnType<typeof marketView>[] = [];
    for (const m of listMarkets(db)) {
      try {
        markets.push(marketView(db, m));
      } catch (err) {
        console.error(`markets: skipping ${m.address}: ${err instanceof Error ? err.message : 'unreadable manifest'}`);
      }
    }
    return c.json({ markets });
  });

  app.get('/v1/markets/:address', (c) => {
    const address = c.req.param('address');
    if (!EVM_ADDRESS_RE.test(address)) return c.json({ error: 'invalid_market_address' }, 400);
    const market = readMarket(db, address);
    return market ? c.json(marketView(db, market)) : c.json({ error: 'market_not_found' }, 404);
  });
}
