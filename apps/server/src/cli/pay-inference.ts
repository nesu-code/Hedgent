/**
 * Private operator CLI: pay for one inference job exactly once.
 *
 *   tsx src/cli/pay-inference.ts <lowercase-uuid-job-id>
 *
 * Retry semantics: the job ID is never generated here (operator runs `uuidgen`
 * and lowercases it). Before the first signed POST the exact signature is
 * persisted locally with mode 0o600; every later run reuses those exact bytes.
 * A changed-terms mismatch, a 202, or a network timeout all mean STOP — the
 * operator reruns the same command with the same job; no different signed
 * payment is ever generated or submitted automatically. Paid artifacts are
 * never deleted. Nothing secret is printed.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { resolveDbPath, resolvePublicOrigin } from '../config.js';
import { exactUsdcTerms, readSignedPayment, signChallenge } from '../payments/x402.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ACCOUNT_ID_RE = /^0\.0\.[1-9]\d*$/;
const DEADLINE_MS = 60_000;

function fail(message: string): never {
  console.error(`pay-inference: ${message}`);
  process.exit(1);
}

function requiredEnv(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (!value || value.trim().length === 0) fail(`missing required env ${key}`);
  return value!;
}

async function main(): Promise<void> {
  const jobId = process.argv[2] ?? '';
  if (!UUID_RE.test(jobId)) {
    fail('usage: tsx src/cli/pay-inference.ts <lowercase-uuid-job-id> (generate one with `uuidgen` and lowercase it)');
  }

  const env = process.env;
  const origin = resolvePublicOrigin(requiredEnv(env, 'HEDGENT_PUBLIC_ORIGIN'));
  const routeToken = requiredEnv(env, 'INFERENCE_ROUTE_TOKEN');
  if (routeToken.length < 32) fail('INFERENCE_ROUTE_TOKEN must be at least 32 characters');
  const payerAccountId = requiredEnv(env, 'INFERENCE_PAYER_ID');
  const payeeAccountId = requiredEnv(env, 'INFERENCE_PAYEE_ID');
  for (const [name, id] of [
    ['INFERENCE_PAYER_ID', payerAccountId],
    ['INFERENCE_PAYEE_ID', payeeAccountId],
  ] as const) {
    if (!ACCOUNT_ID_RE.test(id)) fail(`${name} must be a canonical 0.0.<id> account`);
  }
  if (payerAccountId === payeeAccountId) fail('payer and payee must be distinct accounts');
  const priceMicros = BigInt(requiredEnv(env, 'INFERENCE_PRICE_MICROS'));
  if (priceMicros <= 0n || priceMicros > BigInt(Number.MAX_SAFE_INTEGER)) {
    fail('INFERENCE_PRICE_MICROS must be a positive safe integer');
  }
  const privateKey = requiredEnv(env, 'HEDGER_PRIVATE_KEY');

  const resourceUrl = `${origin}/v1/inference/${jobId}`;
  const terms = exactUsdcTerms(payeeAccountId, priceMicros);

  // Signature persistence: sibling `signatures` directory next to the state DB,
  // hardened permissions, one file per job.
  const signatureDir = env.HEDGENT_SIGNATURE_DIR && env.HEDGENT_SIGNATURE_DIR.trim().length > 0
    ? path.resolve(env.HEDGENT_SIGNATURE_DIR)
    : path.join(path.dirname(resolveDbPath(env)), 'signatures');
  mkdirSync(signatureDir, { recursive: true, mode: 0o700 });
  const signatureFile = path.join(signatureDir, `${jobId}.payment-signature`);

  let signatureHeader: string | null = null;
  try {
    signatureHeader = readFileSync(signatureFile, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      fail('could not read the stored signature; will not generate a replacement');
    }
  }

  if (signatureHeader !== null) {
    // Existing bytes are authoritative: validate them against the current
    // terms. Changed terms mean stop — never regenerate a different payment.
    try {
      readSignedPayment(signatureHeader, resourceUrl, terms);
    } catch {
      fail('stored signature does not match current terms; reconcile manually, will not regenerate');
    }
  } else {
    // No stored signature: ask the server for its challenge first, unsigned.
    let challenge: Response;
    try {
      challenge = await fetch(resourceUrl, {
        method: 'POST',
        headers: { authorization: `Bearer ${routeToken}` },
        redirect: 'error',
        signal: AbortSignal.timeout(DEADLINE_MS),
      });
    } catch {
      fail('unsigned challenge request failed; check server and rerun with the same job id');
    }
    const advertised = challenge.headers.get('payment-required');
    if (challenge.status !== 402 || !advertised) {
      fail(`expected a 402 payment challenge, got HTTP ${challenge.status}; nothing signed or submitted`);
    }
    let signed: string;
    try {
      signed = await signChallenge(resourceUrl, advertised, {
        payeeAccountId,
        amountMicros: priceMicros,
        payerAccountId,
        privateKey,
      });
    } catch {
      fail('advertised terms did not match the expected price/asset/payee/fee payer/timeout; nothing signed');
    }
    // Persist the exact bytes BEFORE the first signed submission. The wx flag
    // makes concurrent local runs fail rather than double-sign.
    try {
      writeFileSync(signatureFile, signed, { flag: 'wx', mode: 0o600, flush: true });
    } catch {
      fail('signature file appeared or is unwritable (possible concurrent run); aborting without submitting');
    }
    signatureHeader = signed;
  }

  let response: Response;
  try {
    response = await fetch(resourceUrl, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${routeToken}`,
        'payment-signature': signatureHeader,
      },
      redirect: 'error',
      signal: AbortSignal.timeout(DEADLINE_MS),
    });
  } catch {
    fail('signed request failed or timed out; outcome unknown — rerun the same command with the same job id');
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await response.json();
    if (typeof parsed === 'object' && parsed !== null) body = parsed as Record<string, unknown>;
  } catch {
    // non-JSON body; status still reported below
  }

  if (response.status === 200) {
    console.log(JSON.stringify({
      jobId,
      status: response.status,
      transactionId: typeof body.transactionId === 'string' ? body.transactionId : null,
    }));
    return;
  }
  if (response.status === 202) {
    fail('settlement not yet indexed (202); rerun the same command with the same job id after a pause');
  }
  fail(`request returned HTTP ${response.status}; no fulfillment. Rerun the same command or reconcile manually`);
}

main().catch(() => {
  fail('unexpected error; nothing further was submitted');
});
