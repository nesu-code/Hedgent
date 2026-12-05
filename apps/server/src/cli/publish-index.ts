/**
 * Private operator CLI: stage one benchmark snapshot, anchor it on HCS,
 * attach the anchor. Exactly-once semantics come from the store: a duplicate
 * run stops safely with the evidence hash; nothing is republished or
 * overwritten. Prints only sanitized identifiers.
 *
 *   tsx src/cli/publish-index.ts <json-file>
 *
 * Input file: { "manifest": {...}, "observation": {...} } — a local controlled
 * path containing the operator-recorded source observation. No receipts are
 * ever synthesized from bare JSON: HCS env must be present BEFORE staging.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseManifest, parseObservation, createSnapshot } from '../benchmark/index.js';
import { initBenchmarkStore, stageSnapshot, attachSnapshotAnchor } from '../benchmark/store.js';
import { publishHcs } from '../chain/hcs.js';
import { openState } from '../state/db.js';
import { resolveDbPath, resolvePublicOrigin } from '../config.js';

function fail(message: string): never {
  console.error(`publish-index: ${message}`);
  process.exit(1);
}

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file) fail('usage: tsx src/cli/publish-index.ts <json-file>');

  const env = process.env;
  if (!env.HCS_ACCOUNT_ID || !env.HCS_PRIVATE_KEY || !env.HCS_TOPIC_ID) {
    fail('HCS_ACCOUNT_ID, HCS_PRIVATE_KEY and HCS_TOPIC_ID must be set before staging anything');
  }
  const origin = resolvePublicOrigin(env.HEDGENT_PUBLIC_ORIGIN ?? 'http://localhost:3001');

  let raw: string;
  try {
    raw = readFileSync(path.resolve(file), 'utf8');
  } catch {
    fail('cannot read input file');
  }
  let parsedInput: unknown;
  try {
    parsedInput = JSON.parse(raw);
  } catch {
    fail('input file is not valid JSON');
  }
  if (typeof parsedInput !== 'object' || parsedInput === null) fail('input must be an object');
  const input = parsedInput as Record<string, unknown>;

  let manifest, observation, snapshot;
  try {
    manifest = parseManifest(input.manifest);
    observation = parseObservation(input.observation);
    snapshot = createSnapshot(manifest, observation, Math.floor(Date.now() / 1000));
  } catch (err) {
    fail(`invalid manifest/observation: ${err instanceof Error ? err.message : 'parse error'}`);
  }

  const db = openState(resolveDbPath(env));
  initBenchmarkStore(db);

  const staged = stageSnapshot(db, manifest, snapshot);
  if (!staged) {
    fail(`duplicate snapshot already staged (evidenceHash ${snapshot.evidenceHash}); nothing republished — reconcile anchors manually if a previous run was interrupted`);
  }

  let anchor;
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
      snapshotUrl: `${origin}/v1/index/evidence/${snapshot.evidenceHash}`,
    }, env);
  } catch {
    // The snapshot is staged but unanchored; do not retry blindly — a partially
    // submitted message may still reach consensus. Operator reconciliation
    // must confirm against the topic before any republish.
    fail(`HCS submission outcome unknown; snapshot staged with evidenceHash ${snapshot.evidenceHash} — reconcile manually before any retry`);
  }

  attachSnapshotAnchor(db, snapshot.evidenceHash, anchor);
  console.log(JSON.stringify({
    evidenceHash: snapshot.evidenceHash,
    topicId: anchor.topicId,
    sequence: anchor.sequence,
  }));
}

main().catch(() => fail('unexpected error'));
