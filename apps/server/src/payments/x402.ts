/**
 * x402 v2 wire helpers for the Hedgent seller side (and, via `signChallenge`,
 * the buyer side used by the pilot/tests). Fixed Blocky402 testnet facilitator,
 * fixed test USDC asset, exact scheme only.
 *
 * The resource URL inside the payment payload is NOT a signature binding — it
 * is wire metadata. Access control for inference comes from the private bearer
 * token plus per-transaction uniqueness in the payments table, never from the URL.
 */
import type { PaymentPayload, PaymentRequirements } from '@x402/core/types';
import { Transaction, TransferTransaction } from '@hiero-ledger/sdk';
import { ExactHederaScheme } from '@x402/hedera/exact/client';
import { createClientHederaSigner, PrivateKey } from '@x402/hedera';
import { normalizeHederaTransactionId } from './hedera-settlement.js';

export const X402_VERSION = 2;
export const HEDERA_TESTNET = 'hedera:testnet';
export const USDC_TESTNET_ASSET = '0.0.429274';
export const FACILITATOR_FEE_PAYER = '0.0.7162784';
export const FACILITATOR_BASE_URL = 'https://api.testnet.blocky402.com';
export const MAX_TIMEOUT_SECONDS = 120;
const HEADER_BYTES_CAP = 32 * 1024;
const FACILITATOR_DEADLINE_MS = 10_000;

const RESOURCE_DESCRIPTION = 'Hedgent paid resource';
const RESOURCE_MIME_TYPE = 'application/json';
const ACCOUNT_ID_RE = /^0\.0\.[1-9]\d*$/;

export function exactUsdcTerms(payTo: string, amountMicros: bigint): PaymentRequirements {
  if (!ACCOUNT_ID_RE.test(payTo)) throw new TypeError('payTo must be a canonical 0.0.<id> account');
  if (amountMicros <= 0n || amountMicros > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new TypeError('amountMicros must be a positive safe integer');
  }
  return {
    scheme: 'exact',
    network: HEDERA_TESTNET,
    asset: USDC_TESTNET_ASSET,
    amount: amountMicros.toString(),
    payTo,
    maxTimeoutSeconds: MAX_TIMEOUT_SECONDS,
    extra: { feePayer: FACILITATOR_FEE_PAYER },
  };
}

function encodeHeader(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
}

function decodeHeaderObject(header: string, label: string): Record<string, unknown> {
  if (header.length > HEADER_BYTES_CAP) throw new Error(`${label} header too large`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
  } catch {
    throw new Error(`${label} header is not base64 JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${label} header must decode to an object`);
  }
  return parsed as Record<string, unknown>;
}

function canonicalResourceInfo(resourceUrl: string) {
  return { url: resourceUrl, description: RESOURCE_DESCRIPTION, mimeType: RESOURCE_MIME_TYPE };
}

export function challengeHeaders(resourceUrl: string, terms: PaymentRequirements): Headers {
  const required = {
    x402Version: X402_VERSION,
    resource: canonicalResourceInfo(resourceUrl),
    accepts: [terms],
  };
  return new Headers({
    'payment-required': encodeHeader(required),
    'cache-control': 'no-store',
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deep equality against the canonical server terms: every field must match, no extras. */
function termsMatchExactly(advertised: unknown, terms: PaymentRequirements): boolean {
  if (!isRecord(advertised)) return false;
  const keys = Object.keys(advertised).sort();
  const expectedKeys = ['scheme', 'network', 'asset', 'amount', 'payTo', 'maxTimeoutSeconds', 'extra'].sort();
  if (JSON.stringify(keys) !== JSON.stringify(expectedKeys)) return false;
  if (
    advertised.scheme !== terms.scheme ||
    advertised.network !== terms.network ||
    advertised.asset !== terms.asset ||
    advertised.amount !== terms.amount ||
    advertised.payTo !== terms.payTo ||
    advertised.maxTimeoutSeconds !== terms.maxTimeoutSeconds
  ) {
    return false;
  }
  const extra = advertised.extra;
  if (!isRecord(extra)) return false;
  const extraKeys = Object.keys(extra);
  return extraKeys.length === 1 && extra.feePayer === terms.extra?.feePayer;
}

/**
 * Parse and strictly validate a PAYMENT-SIGNATURE header against the canonical
 * server terms, returning a reconstructed payload built only from validated
 * parts plus the normalized native transaction ID decoded from the signed bytes.
 */
export function readSignedPayment(
  header: string,
  resourceUrl: string,
  terms: PaymentRequirements
): { payload: PaymentPayload; transactionId: string } {
  const decoded = decodeHeaderObject(header, 'PAYMENT-SIGNATURE');
  if (decoded.x402Version !== X402_VERSION) throw new Error('unsupported x402 version');
  if (!isRecord(decoded.resource) || decoded.resource.url !== resourceUrl) {
    throw new Error('resource mismatch');
  }
  if (!termsMatchExactly(decoded.accepted, terms)) throw new Error('terms mismatch');
  if (!isRecord(decoded.payload) || typeof decoded.payload.transaction !== 'string') {
    throw new Error('payload transaction missing');
  }
  const txBase64 = decoded.payload.transaction;
  if (txBase64.length > HEADER_BYTES_CAP) throw new Error('payload transaction too large');

  let transaction: Transaction;
  try {
    transaction = Transaction.fromBytes(Buffer.from(txBase64, 'base64'));
  } catch {
    throw new Error('payload transaction is not decodable');
  }
  if (!(transaction instanceof TransferTransaction)) {
    throw new Error('payload transaction must be a transfer');
  }
  const txId = transaction.transactionId;
  if (!txId || !txId.accountId || !txId.validStart) {
    throw new Error('transaction ID incomplete');
  }
  if (txId.scheduled) throw new Error('scheduled transactions are not accepted');
  if (txId.nonce !== null && txId.nonce !== undefined && txId.nonce.toNumber() !== 0) {
    throw new Error('nonzero-nonce child transactions are not accepted');
  }
  const account = txId.accountId.toString();
  if (account !== FACILITATOR_FEE_PAYER) {
    throw new Error('transaction fee payer is not the facilitator');
  }
  const sdkForm = `${account}@${txId.validStart.seconds.toString()}.${txId.validStart.nanos.toString()}`;
  const transactionId = normalizeHederaTransactionId(sdkForm);

  // Reconstruct the payload from server-validated parts only; nothing else
  // the caller sent (extensions, unknown fields, transferExecutor) is forwarded.
  const payload: PaymentPayload = {
    x402Version: X402_VERSION,
    resource: canonicalResourceInfo(resourceUrl),
    accepted: terms,
    payload: { transaction: txBase64 },
  };
  return { payload, transactionId };
}

async function postFacilitator(path: string, body: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(`${FACILITATOR_BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(FACILITATOR_DEADLINE_MS),
  });
  if (!response.ok) throw new Error(`facilitator ${path} failed: HTTP ${response.status}`);
  const parsed: unknown = await response.json();
  if (!isRecord(parsed)) throw new Error(`facilitator ${path} malformed response`);
  return parsed;
}

function facilitatorBody(payload: PaymentPayload, terms: PaymentRequirements) {
  return { x402Version: X402_VERSION, paymentPayload: payload, paymentRequirements: terms };
}

/** Verify with the facilitator; returns the canonical verified native buyer account ID. */
export async function verifySignedPayment(payload: PaymentPayload, terms: PaymentRequirements): Promise<string> {
  const result = await postFacilitator('/verify', facilitatorBody(payload, terms));
  if (result.isValid !== true) throw new Error('payment verification failed');
  if (typeof result.payer !== 'string' || !ACCOUNT_ID_RE.test(result.payer)) {
    throw new Error('verified payer missing or malformed');
  }
  return result.payer;
}

/**
 * Submit for settlement exactly once. Requires success, exact network, the
 * returned transaction matching the decoded native ID, and any returned payer
 * matching the verified payer. Any throw is ambiguous: never retry — resolve
 * against the Mirror Node instead.
 */
export async function submitSignedPayment(
  payload: PaymentPayload,
  terms: PaymentRequirements,
  transactionId: string,
  payer: string
): Promise<void> {
  const result = await postFacilitator('/settle', facilitatorBody(payload, terms));
  if (result.success !== true) throw new Error('settlement did not succeed');
  if (result.network !== HEDERA_TESTNET) throw new Error('settlement network mismatch');
  if (typeof result.transaction !== 'string') throw new Error('settlement transaction missing');
  let settledId: string;
  try {
    settledId = normalizeHederaTransactionId(result.transaction);
  } catch {
    throw new Error('settlement transaction ID malformed');
  }
  if (settledId !== transactionId) throw new Error('settlement transaction ID mismatch');
  if (result.payer !== undefined && result.payer !== payer) throw new Error('settlement payer mismatch');
}

/**
 * Buyer-side helper (used by the pilot and tests, never invoked by this
 * server): validate an advertised PAYMENT-REQUIRED header in full against the
 * expected server terms, sign it, and return the PAYMENT-SIGNATURE header value.
 */
export async function signChallenge(
  resourceUrl: string,
  header: string,
  limit: { payeeAccountId: string; amountMicros: bigint; payerAccountId: string; privateKey: string }
): Promise<string> {
  const terms = exactUsdcTerms(limit.payeeAccountId, limit.amountMicros);
  const decoded = decodeHeaderObject(header, 'PAYMENT-REQUIRED');
  if (decoded.x402Version !== X402_VERSION) throw new Error('unsupported x402 version');
  if (!isRecord(decoded.resource) || decoded.resource.url !== resourceUrl) {
    throw new Error('resource mismatch');
  }
  if (!Array.isArray(decoded.accepts) || decoded.accepts.length !== 1) {
    throw new Error('expected exactly one acceptable terms entry');
  }
  if (!termsMatchExactly(decoded.accepts[0], terms)) {
    throw new Error('advertised terms do not match expected price/asset/payee/fee payer/timeout');
  }

  const signer = createClientHederaSigner(
    limit.payerAccountId,
    PrivateKey.fromStringECDSA(limit.privateKey),
    { network: HEDERA_TESTNET }
  );
  const scheme = new ExactHederaScheme(signer);
  const result = await scheme.createPaymentPayload(X402_VERSION, terms);

  const payload: PaymentPayload = {
    x402Version: X402_VERSION,
    resource: canonicalResourceInfo(resourceUrl),
    accepted: terms,
    payload: result.payload,
  };
  return encodeHeader(payload);
}

/** PAYMENT-RESPONSE header for a successfully settled, fulfilled payment. */
export function settlementHeaders(txId: string, payer: string): Headers {
  const body = {
    success: true,
    network: HEDERA_TESTNET,
    transaction: txId,
    payer,
  };
  return new Headers({
    'payment-response': encodeHeader(body),
    'cache-control': 'no-store',
  });
}
