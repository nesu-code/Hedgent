/**
 * Buyer side of the paid snapshot route, with pay-inference's discipline:
 * the exact signed bytes are persisted (0o600, `wx`) before the first signed
 * GET and reused verbatim on every retry. Changed terms, a 202 or a network
 * failure all mean STOP; a different payment is never generated automatically.
 * Fetch and signing are injected so tests never touch a network or a key.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { exactUsdcTerms, readSignedPayment, signChallenge } from './x402.js';

const DEADLINE_MS = 60_000;
const ROUND_RE = /^0x[0-9a-f]{64}$/;

export class BuyerStop extends Error {}

export interface SnapshotPurchase {
  round: string;
  status: 200;
  transactionId: string;
  amountMicros: string;
  evidenceHash: string;
  indexE6: string;
}

export interface BuyerOptions {
  round: string;
  origin: string;
  payerAccountId: string;
  payeeAccountId: string;
  priceMicros: bigint;
  privateKey: string;
  signatureDir: string;
  fetchFn?: typeof fetch;
  sign?: typeof signChallenge;
  validate?: typeof readSignedPayment;
}

export async function buySnapshot(o: BuyerOptions): Promise<SnapshotPurchase> {
  if (!ROUND_RE.test(o.round)) throw new BuyerStop('round must be a lowercase 0x-prefixed 32-byte evidence hash');
  const doFetch = o.fetchFn ?? fetch;
  const sign = o.sign ?? signChallenge;
  const validate = o.validate ?? readSignedPayment;
  const resourceUrl = `${o.origin}/v1/index/snapshots/${o.round}`;
  const terms = exactUsdcTerms(o.payeeAccountId, o.priceMicros);

  mkdirSync(o.signatureDir, { recursive: true, mode: 0o700 });
  const signatureFile = path.join(o.signatureDir, `snapshot-${o.round}.payment-signature`);

  let signatureHeader: string | null = null;
  try {
    signatureHeader = readFileSync(signatureFile, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new BuyerStop('could not read the stored signature; will not generate a replacement');
    }
  }

  if (signatureHeader !== null) {
    try {
      validate(signatureHeader, resourceUrl, terms);
    } catch {
      throw new BuyerStop('stored signature does not match current terms; reconcile manually, will not regenerate');
    }
  } else {
    let challenge: Response;
    try {
      challenge = await doFetch(resourceUrl, { redirect: 'error', signal: AbortSignal.timeout(DEADLINE_MS) });
    } catch {
      throw new BuyerStop('unsigned challenge request failed; rerun with the same round');
    }
    const advertised = challenge.headers.get('payment-required');
    if (challenge.status !== 402 || !advertised) {
      throw new BuyerStop(`expected a 402 payment challenge, got HTTP ${challenge.status}; nothing signed or submitted`);
    }
    let signed: string;
    try {
      signed = await sign(resourceUrl, advertised, {
        payeeAccountId: o.payeeAccountId,
        amountMicros: o.priceMicros,
        payerAccountId: o.payerAccountId,
        privateKey: o.privateKey,
      });
    } catch {
      throw new BuyerStop('advertised terms did not match the expected price/asset/payee/fee payer/timeout; nothing signed');
    }
    try {
      writeFileSync(signatureFile, signed, { flag: 'wx', mode: 0o600, flush: true });
    } catch {
      throw new BuyerStop('signature file appeared or is unwritable (possible concurrent run); aborting without submitting');
    }
    signatureHeader = signed;
  }

  let response: Response;
  try {
    response = await doFetch(resourceUrl, {
      headers: { 'payment-signature': signatureHeader },
      redirect: 'error',
      signal: AbortSignal.timeout(DEADLINE_MS),
    });
  } catch {
    throw new BuyerStop('signed request failed or timed out; outcome unknown, rerun the same command with the same round');
  }
  if (response.status === 202) {
    throw new BuyerStop('settlement not yet indexed (202); rerun the same command with the same round after a pause');
  }
  if (response.status !== 200) {
    throw new BuyerStop(`request returned HTTP ${response.status}; no fulfillment. Rerun the same command or reconcile manually`);
  }

  // Trust nothing the server says beyond what we can check against the request.
  let body: { packet?: { evidenceHash?: unknown; canonicalSnapshot?: unknown }; purchase?: { transactionId?: unknown; amountMicros?: unknown } };
  try {
    body = (await response.json()) as typeof body;
  } catch {
    throw new BuyerStop('fulfilled response was not JSON; reconcile manually');
  }
  const { packet, purchase } = body;
  if (!packet || packet.evidenceHash !== o.round || typeof packet.canonicalSnapshot !== 'string') {
    throw new BuyerStop('artifact does not match the purchased round; reconcile manually');
  }
  if (!purchase || typeof purchase.transactionId !== 'string' || purchase.amountMicros !== o.priceMicros.toString()) {
    throw new BuyerStop('receipt does not match the expected price; reconcile manually');
  }
  let indexE6: unknown;
  try {
    indexE6 = (JSON.parse(packet.canonicalSnapshot) as { indexE6?: unknown }).indexE6;
  } catch {
    indexE6 = undefined;
  }
  if (typeof indexE6 !== 'string' && typeof indexE6 !== 'number') {
    throw new BuyerStop('artifact has no index value; reconcile manually');
  }
  return {
    round: o.round,
    status: 200,
    transactionId: purchase.transactionId,
    amountMicros: purchase.amountMicros,
    evidenceHash: packet.evidenceHash,
    indexE6: String(indexE6),
  };
}
