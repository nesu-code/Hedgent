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
import { parseManifest, parseObservation } from '../benchmark/index.js';
import { PublishError, publishSnapshot } from '../benchmark/publish.js';
import { resolvePublicOrigin } from '../config.js';
import { fail, openOperatorDb } from './common.js';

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

  let manifest, observation;
  try {
    manifest = parseManifest(input.manifest);
    observation = parseObservation(input.observation);
  } catch (err) {
    fail(`invalid manifest/observation: ${err instanceof Error ? err.message : 'parse error'}`);
  }

  try {
    const { snapshot, anchor } = await publishSnapshot(openOperatorDb(env), manifest, observation, env, origin);
    console.log(JSON.stringify({ evidenceHash: snapshot.evidenceHash, topicId: anchor.topicId, sequence: anchor.sequence }));
  } catch (err) {
    fail(err instanceof PublishError ? err.message : `invalid manifest/observation: ${err instanceof Error ? err.message : 'parse error'}`);
  }
}

main().catch(() => fail('unexpected error'));
