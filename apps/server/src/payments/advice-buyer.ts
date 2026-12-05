/**
 * Buyer side of POST /v1/advise, with the snapshot buyer's discipline: the
 * exact signed bytes are persisted (0o600, `wx`) before the first signed POST
 * and reused verbatim on every retry, keyed by the request hash. Changed
 * terms, a 202 or a network failure all mean STOP; a different payment is
 * never generated automatically. Fetch and signing are injected so tests never
 * touch a network or a key.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseAdviceRequest, requestHash, type AdviceItem } from '../advisor/plan.js';
import { exactUsdcTerms, readSignedPayment, signChallenge } from './x402.js';
import { BuyerStop } from './snapshot-buyer.js';

const DEADLINE_MS = 90_000;

export interface AdvicePurchase {
  transactionId: string | null;
  requestHash: string;
  advice: AdviceItem[];
  validForSeconds: number;
  notAdvice: string;
}

export interface AdviceBuyerOptions {
  /** The request body object: `{ exposures: [...] }`. */
  request: unknown;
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

function transactionOf(header: string | null): string | null {
  if (!header) return null;
  try {
    const decoded = JSON.parse(Buffer.from(header, 'base64').toString('utf8')) as { transaction?: unknown };
    return typeof decoded.transaction === 'string' ? decoded.transaction : null;
  } catch {
    return null;
  }
}

export async function buyAdvice(o: AdviceBuyerOptions): Promise<AdvicePurchase> {
  let exposures;
  try {
    exposures = parseAdviceRequest(o.request);
  } catch (error) {
    throw new BuyerStop(`invalid request: ${error instanceof Error ? error.message : 'invalid'}`);
  }
  const hash = requestHash(exposures);
  const doFetch = o.fetchFn ?? fetch;
  const sign = o.sign ?? signChallenge;
  const validate = o.validate ?? readSignedPayment;
  const resourceUrl = `${o.origin}/v1/advise`;
  const terms = exactUsdcTerms(o.payeeAccountId, o.priceMicros);
  const body = JSON.stringify(o.request);
  const post = (headers: Record<string, string>) =>
    doFetch(resourceUrl, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body, redirect: 'error', signal: AbortSignal.timeout(DEADLINE_MS) });

  mkdirSync(o.signatureDir, { recursive: true, mode: 0o700 });
  const signatureFile = path.join(o.signatureDir, `advice-${hash}.payment-signature`);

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
      challenge = await post({});
    } catch {
      throw new BuyerStop('unsigned challenge request failed; rerun with the same request');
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
    response = await post({ 'payment-signature': signatureHeader });
  } catch {
    throw new BuyerStop('signed request failed or timed out; outcome unknown, rerun the same command with the same request');
  }
  if (response.status === 202) {
    throw new BuyerStop('settlement not yet indexed (202); rerun the same command with the same request after a pause');
  }
  if (response.status !== 200) {
    throw new BuyerStop(`request returned HTTP ${response.status}; no fulfillment. Rerun the same command or reconcile manually`);
  }

  // Trust nothing the server says beyond what we can check against the request.
  let parsed: { advice?: unknown; validForSeconds?: unknown; notAdvice?: unknown };
  try {
    parsed = (await response.json()) as typeof parsed;
  } catch {
    throw new BuyerStop('fulfilled response was not JSON; reconcile manually');
  }
  const { advice, validForSeconds, notAdvice } = parsed;
  if (
    !Array.isArray(advice) ||
    advice.length !== exposures.length ||
    advice.some((item, i) => (item as { exposureId?: unknown })?.exposureId !== exposures[i].id) ||
    typeof validForSeconds !== 'number' ||
    typeof notAdvice !== 'string'
  ) {
    throw new BuyerStop('advice does not match the purchased request; reconcile manually');
  }
  return {
    transactionId: transactionOf(response.headers.get('payment-response')),
    requestHash: hash,
    advice: advice as AdviceItem[],
    validForSeconds,
    notAdvice,
  };
}
