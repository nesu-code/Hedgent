/**
 * Read-only public index endpoints. Only anchored snapshots are ever served —
 * staged-but-unanchored rows are invisible. Evidence responses are immutable
 * and reproduce byte-for-byte from the published canonical string. The server
 * never calls HCS or any write path on request.
 */
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { latestAnchoredSnapshot, listAnchoredSnapshots, readManifest, readSnapshot } from './store.js';

const HEX32_RE = /^0x[0-9a-f]{64}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function registerBenchmarkRoutes(app: Hono, db: DatabaseSync): void {
  app.get('/v1/index', (c) => {
    const latest = latestAnchoredSnapshot(db);
    if (!latest) return c.json({ error: 'no_index_observation' }, 404);
    return c.json({
      seriesId: latest.seriesId,
      mode: latest.mode,
      evidenceHash: latest.evidenceHash,
      manifestHash: latest.manifestHash,
      observedAt: latest.observedAt,
      sourceObservedAt: latest.sourceObservedAt,
      indexE6: latest.indexE6,
      anchor: latest.anchor,
      manifest: readManifest(db, latest.seriesId),
      snapshotUrl: `/v1/index/evidence/${latest.evidenceHash}`,
    });
  });

  app.get('/v1/index/history/:seriesId', (c) => {
    const seriesId = c.req.param('seriesId');
    if (!SLUG_RE.test(seriesId)) return c.json({ error: 'invalid_series_id' }, 400);
    return c.json({ seriesId, points: listAnchoredSnapshots(db, seriesId) });
  });

  app.get('/v1/index/evidence/:hash', (c) => {
    const hash = c.req.param('hash');
    if (!HEX32_RE.test(hash)) return c.json({ error: 'invalid_evidence_hash' }, 400);
    const snapshot = readSnapshot(db, hash);
    if (!snapshot || !snapshot.anchor) return c.json({ error: 'evidence_not_found' }, 404);
    const manifest = readManifest(db, snapshot.seriesId);
    if (!manifest) return c.json({ error: 'evidence_not_found' }, 404);
    c.header('cache-control', 'public, immutable, max-age=31536000');
    return c.json({
      v: 1,
      seriesId: snapshot.seriesId,
      mode: snapshot.mode,
      evidenceHash: snapshot.evidenceHash,
      manifestHash: snapshot.manifestHash,
      observedAt: snapshot.observedAt,
      sourceObservedAt: snapshot.sourceObservedAt,
      indexE6: snapshot.indexE6,
      manifest,
      canonicalSnapshot: snapshot.canonicalSnapshot,
      anchor: snapshot.anchor,
    });
  });
}
