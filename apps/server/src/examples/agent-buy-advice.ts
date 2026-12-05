/**
 * Example: an external agent buys a hedge plan from the Hedgent Hedge Advisor
 * over x402, exactly once per request.
 *
 *   HEDGENT_API=https://… ADVISOR_PAYEE_ID=0.0.<seller> ADVISOR_PRICE_MICROS=<from the 402> \
 *   AGENT_ACCOUNT_ID=0.0.<yours> AGENT_PRIVATE_KEY=<your ECDSA key> \
 *     tsx src/examples/agent-buy-advice.ts <exposures.json>
 *
 * <exposures.json> is `{ "exposures": [ { id, label, valueUsd, hurtsWhen, hedgeRatioPct, kind } ] }`
 * (see docs/exposures.example.json for the entry shape). Your own account pays;
 * the server learns the payer from the signed payment, not from this script.
 * The signed bytes are saved under HEDGENT_SIGNATURE_DIR (default ./signatures)
 * before the first paid request and reused on every rerun, so a rerun can never
 * pay twice. The plan is indicative: to trade it, call POST /v1/quotes for each
 * market and side (see agent-hedge.ts).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseCanonicalAccountId, resolvePublicOrigin } from '../config.js';
import { buyAdvice } from '../payments/advice-buyer.js';
import { BuyerStop } from '../payments/snapshot-buyer.js';
import { fail, positiveIntEnv, requiredEnv } from '../cli/common.js';

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file) fail('usage: agent-buy-advice.ts <exposures.json>');
  const env = process.env;
  let request: unknown;
  try {
    request = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    fail('could not read exposures file as JSON');
  }
  let payerAccountId: string;
  let payeeAccountId: string;
  try {
    payerAccountId = parseCanonicalAccountId(requiredEnv(env, 'AGENT_ACCOUNT_ID'), 'AGENT_ACCOUNT_ID');
    payeeAccountId = parseCanonicalAccountId(requiredEnv(env, 'ADVISOR_PAYEE_ID'), 'ADVISOR_PAYEE_ID');
  } catch (error) {
    fail(error instanceof Error ? error.message : 'invalid account id');
  }
  const signatureDir = path.resolve(env.HEDGENT_SIGNATURE_DIR?.trim() || 'signatures');
  try {
    const purchase = await buyAdvice({
      request,
      origin: resolvePublicOrigin(env.HEDGENT_API?.trim() || requiredEnv(env, 'HEDGENT_PUBLIC_ORIGIN')),
      payerAccountId,
      payeeAccountId,
      priceMicros: positiveIntEnv(env, 'ADVISOR_PRICE_MICROS'),
      privateKey: requiredEnv(env, 'AGENT_PRIVATE_KEY'),
      signatureDir,
    });
    console.log(JSON.stringify(purchase, null, 2));
  } catch (error) {
    fail(error instanceof BuyerStop ? error.message : 'unexpected error; nothing further was submitted');
  }
}

void main();
