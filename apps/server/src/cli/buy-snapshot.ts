/**
 * Private operator CLI: buy one anchored index snapshot over x402, exactly once.
 *
 *   tsx src/cli/buy-snapshot.ts <0x-evidence-hash>
 *
 * Same retry discipline as pay-inference: the signature is persisted before the
 * first signed GET and the same bytes are reused on every rerun. Stdout is one
 * JSON line with the receipt (transactionId) and the packet's evidenceHash and
 * indexE6. The paying account must be SNAPSHOT_BUYER_ID (the route's allowlist).
 * Env: HEDGENT_PUBLIC_ORIGIN, SNAPSHOT_BUYER_ID, SNAPSHOT_PAYEE_ID,
 * SNAPSHOT_PRICE_MICROS, HEDGER_PRIVATE_KEY (ECDSA key of the buyer account).
 */
import path from 'node:path';
import { parseCanonicalAccountId, resolveDbPath, resolvePublicOrigin } from '../config.js';
import { BuyerStop, buySnapshot } from '../payments/snapshot-buyer.js';
import { fail, positiveIntEnv, requiredEnv } from './common.js';

async function main(): Promise<void> {
  const round = process.argv[2] ?? '';
  const env = process.env;
  let payerAccountId: string;
  let payeeAccountId: string;
  try {
    payerAccountId = parseCanonicalAccountId(requiredEnv(env, 'SNAPSHOT_BUYER_ID'), 'SNAPSHOT_BUYER_ID');
    payeeAccountId = parseCanonicalAccountId(requiredEnv(env, 'SNAPSHOT_PAYEE_ID'), 'SNAPSHOT_PAYEE_ID');
  } catch (error) {
    fail(error instanceof Error ? error.message : 'invalid account id');
  }
  const signatureDir = env.HEDGENT_SIGNATURE_DIR && env.HEDGENT_SIGNATURE_DIR.trim().length > 0
    ? path.resolve(env.HEDGENT_SIGNATURE_DIR)
    : path.join(path.dirname(resolveDbPath(env)), 'signatures');
  try {
    const purchase = await buySnapshot({
      round,
      origin: resolvePublicOrigin(requiredEnv(env, 'HEDGENT_PUBLIC_ORIGIN')),
      payerAccountId,
      payeeAccountId,
      priceMicros: positiveIntEnv(env, 'SNAPSHOT_PRICE_MICROS'),
      privateKey: requiredEnv(env, 'HEDGER_PRIVATE_KEY'),
      signatureDir,
    });
    console.log(JSON.stringify(purchase));
  } catch (error) {
    fail(error instanceof BuyerStop ? error.message : 'unexpected error; nothing further was submitted');
  }
}

void main();
