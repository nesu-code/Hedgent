/**
 * Stage → anchor → attach, exactly once per snapshot. Shared by the
 * publish-index CLI, market creation and the settlement keeper.
 */
import type { DatabaseSync } from 'node:sqlite';
import { publishHcs, type TopicAnchor } from '../chain/hcs.js';
import { createSnapshot, type BenchmarkManifest, type BenchmarkSnapshot, type IndexObservation } from './index.js';
import { attachSnapshotAnchor, stageSnapshot } from './store.js';

export class PublishError extends Error {}

export async function publishSnapshot(
  db: DatabaseSync,
  manifest: BenchmarkManifest,
  observation: IndexObservation,
  env: NodeJS.ProcessEnv,
  publicOrigin: string,
): Promise<{ snapshot: BenchmarkSnapshot; anchor: TopicAnchor }> {
  if (!env.HCS_ACCOUNT_ID || !env.HCS_PRIVATE_KEY || !env.HCS_TOPIC_ID) {
    throw new PublishError('HCS_ACCOUNT_ID, HCS_PRIVATE_KEY and HCS_TOPIC_ID must be set before staging anything');
  }
  const snapshot = createSnapshot(manifest, observation, Math.floor(Date.now() / 1000));
  if (!stageSnapshot(db, manifest, snapshot)) {
    throw new PublishError(`duplicate snapshot already staged (evidenceHash ${snapshot.evidenceHash}); nothing republished — reconcile anchors manually if a previous run was interrupted`);
  }

  let anchor: TopicAnchor;
  try {
    anchor = await publishHcs({
      v: 1,
      kind: 'index',
      seriesId: snapshot.seriesId,
      manifestHash: snapshot.manifestHash,
      evidenceHash: snapshot.evidenceHash,
      indexE6: snapshot.indexE6,
      observedAt: snapshot.observedAt,
      mode: snapshot.mode,
      snapshotUrl: `${publicOrigin}/v1/index/evidence/${snapshot.evidenceHash}`,
    }, env);
  } catch {
    // Staged but unanchored. Never retry blindly: a partially submitted message
    // may still reach consensus, so the operator reconciles against the topic first.
    throw new PublishError(`HCS submission outcome unknown; snapshot staged with evidenceHash ${snapshot.evidenceHash} — reconcile manually before any retry`);
  }
  attachSnapshotAnchor(db, snapshot.evidenceHash, anchor);
  return { snapshot, anchor };
}
