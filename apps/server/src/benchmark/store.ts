/**
 * Durable benchmark store. Manifests are frozen at first insert and never
 * overwritten; snapshots are immutable rows keyed by evidence hash. HCS
 * anchors attach exactly once (NULL -> value CAS).
 *
 * Interruption note: if the process dies after HCS consensus but before the
 * anchor is attached, the row stays staged-but-unanchored. Nothing here
 * auto-republishes — a later operator reconciliation flow must handle it, and
 * unanchored snapshots are never served as official index data.
 */
import type { DatabaseSync } from 'node:sqlite';
import { inWriteTransaction } from '../state/db.js';
import {
  parseManifest,
  manifestDigest,
  type BenchmarkManifest,
  type BenchmarkSnapshot,
} from './index.js';
import type { TopicAnchor } from '../chain/hcs.js';

export function initBenchmarkStore(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS benchmark_manifests (
      series_id TEXT PRIMARY KEY,
      manifest_hash TEXT NOT NULL UNIQUE,
      manifest_json TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS benchmark_snapshots (
      evidence_hash TEXT PRIMARY KEY,
      series_id TEXT NOT NULL REFERENCES benchmark_manifests(series_id),
      observed_at INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      anchor_json TEXT,
      UNIQUE(series_id, observed_at)
    ) STRICT;
  `);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseStoredSnapshot(value: unknown): BenchmarkSnapshot {
  // Strict re-validation of stored rows; constructed from validated keys only.
  if (!isRecord(value)) throw new TypeError('stored snapshot is not an object');
  const hex = /^0x[0-9a-f]{64}$/;
  if (value.v !== 1) throw new TypeError('stored snapshot v must be 1');
  if (typeof value.seriesId !== 'string') throw new TypeError('stored snapshot seriesId invalid');
  if (value.mode !== 'live' && value.mode !== 'replay') throw new TypeError('stored snapshot mode invalid');
  if (typeof value.manifestHash !== 'string' || !hex.test(value.manifestHash)) throw new TypeError('stored snapshot manifestHash invalid');
  if (typeof value.evidenceHash !== 'string' || !hex.test(value.evidenceHash)) throw new TypeError('stored snapshot evidenceHash invalid');
  if (typeof value.observedAt !== 'number' || !Number.isSafeInteger(value.observedAt)) throw new TypeError('stored snapshot observedAt invalid');
  if (typeof value.sourceObservedAt !== 'number' || !Number.isSafeInteger(value.sourceObservedAt)) throw new TypeError('stored snapshot sourceObservedAt invalid');
  if (typeof value.indexE6 !== 'string') throw new TypeError('stored snapshot indexE6 invalid');
  if (typeof value.canonicalSnapshot !== 'string') throw new TypeError('stored snapshot canonicalSnapshot invalid');
  return {
    v: 1,
    seriesId: value.seriesId,
    mode: value.mode,
    manifestHash: value.manifestHash as `0x${string}`,
    evidenceHash: value.evidenceHash as `0x${string}`,
    observedAt: value.observedAt,
    sourceObservedAt: value.sourceObservedAt,
    indexE6: value.indexE6,
    canonicalSnapshot: value.canonicalSnapshot,
  };
}

function parseAnchor(value: unknown): TopicAnchor {
  if (!isRecord(value)) throw new TypeError('stored anchor is not an object');
  if (typeof value.topicId !== 'string' || typeof value.sequence !== 'string' || typeof value.transactionId !== 'string') {
    throw new TypeError('stored anchor shape invalid');
  }
  return { topicId: value.topicId, sequence: value.sequence, transactionId: value.transactionId };
}

function rowToSnapshot(row: unknown): BenchmarkSnapshot & { anchor: TopicAnchor | null } {
  if (!isRecord(row)) throw new TypeError('unexpected snapshot row');
  const snapshot = parseStoredSnapshot(JSON.parse(String(row.snapshot_json)));
  const anchor = row.anchor_json === null || row.anchor_json === undefined ? null : parseAnchor(JSON.parse(String(row.anchor_json)));
  return { ...snapshot, anchor };
}

/**
 * Stage a snapshot atomically: freezes the manifest on first sight, requires
 * the exact same manifest hash on reuse. Returns false when this exact
 * evidence hash was already staged (safe retry); throws when the series/time
 * pair conflicts with different content or the manifest differs.
 */
export function stageSnapshot(db: DatabaseSync, manifest: BenchmarkManifest, snapshot: BenchmarkSnapshot): boolean {
  return inWriteTransaction(db, () => {
    if (snapshot.manifestHash !== manifestDigest(manifest)) {
      throw new Error('snapshot does not match the supplied manifest');
    }
    if (snapshot.seriesId !== manifest.seriesId) {
      throw new Error('snapshot series does not match the supplied manifest');
    }

    const existingManifest = db
      .prepare('SELECT manifest_hash, manifest_json FROM benchmark_manifests WHERE series_id = ?')
      .get(manifest.seriesId) as Record<string, unknown> | undefined;
    if (existingManifest) {
      if (existingManifest.manifest_hash !== snapshot.manifestHash) {
        throw new Error(`series ${manifest.seriesId} is frozen to a different manifest; refusing to overwrite`);
      }
    } else {
      db.prepare('INSERT INTO benchmark_manifests (series_id, manifest_hash, manifest_json) VALUES (?, ?, ?)').run(
        manifest.seriesId,
        snapshot.manifestHash,
        JSON.stringify(manifest)
      );
    }

    const existingSnapshot = db
      .prepare('SELECT evidence_hash FROM benchmark_snapshots WHERE evidence_hash = ?')
      .get(snapshot.evidenceHash);
    if (existingSnapshot) return false; // exact retry; nothing to do

    const sameSlot = db
      .prepare('SELECT evidence_hash FROM benchmark_snapshots WHERE series_id = ? AND observed_at = ?')
      .get(snapshot.seriesId, snapshot.observedAt) as Record<string, unknown> | undefined;
    if (sameSlot && sameSlot.evidence_hash !== snapshot.evidenceHash) {
      throw new Error(`conflicting snapshot already staged for series ${snapshot.seriesId} at ${snapshot.observedAt}`);
    }

    db.prepare(
      'INSERT INTO benchmark_snapshots (evidence_hash, series_id, observed_at, snapshot_json, anchor_json) VALUES (?, ?, ?, ?, NULL)'
    ).run(snapshot.evidenceHash, snapshot.seriesId, snapshot.observedAt, JSON.stringify(snapshot));
    return true;
  });
}

/** Attach the HCS anchor exactly once; throws if the row is missing or already anchored. */
export function attachSnapshotAnchor(db: DatabaseSync, evidenceHash: string, anchor: TopicAnchor): void {
  const result = db
    .prepare('UPDATE benchmark_snapshots SET anchor_json = ? WHERE evidence_hash = ? AND anchor_json IS NULL')
    .run(JSON.stringify(anchor), evidenceHash);
  if (Number(result.changes) !== 1) {
    throw new Error(`anchor attach failed for ${evidenceHash}: missing or already anchored`);
  }
}

export function readManifest(db: DatabaseSync, seriesId: string): BenchmarkManifest | null {
  const row = db.prepare('SELECT manifest_json FROM benchmark_manifests WHERE series_id = ?').get(seriesId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  return parseManifest(JSON.parse(String(row.manifest_json)));
}

export function readSnapshot(db: DatabaseSync, evidenceHash: string): (BenchmarkSnapshot & { anchor: TopicAnchor | null }) | null {
  const row = db.prepare('SELECT snapshot_json, anchor_json FROM benchmark_snapshots WHERE evidence_hash = ?').get(evidenceHash);
  if (!row) return null;
  return rowToSnapshot(row);
}

export function latestAnchoredSnapshot(
  db: DatabaseSync,
  seriesId?: string
): (BenchmarkSnapshot & { anchor: TopicAnchor }) | null {
  const row = (
    seriesId
      ? db
          .prepare(
            'SELECT snapshot_json, anchor_json FROM benchmark_snapshots WHERE series_id = ? AND anchor_json IS NOT NULL ORDER BY observed_at DESC LIMIT 1'
          )
          .get(seriesId)
      : db
          .prepare(
            'SELECT snapshot_json, anchor_json FROM benchmark_snapshots WHERE anchor_json IS NOT NULL ORDER BY observed_at DESC LIMIT 1'
          )
          .get()
  ) as Record<string, unknown> | undefined;
  if (!row) return null;
  const parsed = rowToSnapshot(row);
  if (!parsed.anchor) return null;
  return { ...parsed, anchor: parsed.anchor };
}

/**
 * Every anchored snapshot for one series, oldest first. Staged-but-unanchored
 * rows are excluded — the same visibility rule as the read endpoints.
 */
export function listAnchoredSnapshots(
  db: DatabaseSync,
  seriesId: string
): { evidenceHash: string; observedAt: number; indexE6: string }[] {
  const rows = db
    .prepare(
      'SELECT snapshot_json FROM benchmark_snapshots WHERE series_id = ? AND anchor_json IS NOT NULL ORDER BY observed_at'
    )
    .all(seriesId) as Record<string, unknown>[];
  return rows.map((row) => {
    const snapshot = parseStoredSnapshot(JSON.parse(String(row.snapshot_json)));
    return { evidenceHash: snapshot.evidenceHash, observedAt: snapshot.observedAt, indexE6: snapshot.indexE6 };
  });
}
