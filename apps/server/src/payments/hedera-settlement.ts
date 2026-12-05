/**
 * Strict read-only confirmation that a Hedera x402 settlement payment reached
 * consensus on testnet, checked against the fixed public Mirror Node.
 * Confirms the payment only — not fulfillment, x402 provenance, or uniqueness
 * against a job; the caller must bind and deduplicate against a trusted quote/job.
 */

export interface ExpectedHederaPayment {
  payerAccountId: string;
  payeeAccountId: string;
  amountMicros: bigint;
}

export interface ConfirmedHederaPayment extends ExpectedHederaPayment {
  transactionId: string;
  consensusTimestamp: string;
}

const MIRROR_BASE = 'https://testnet.mirrornode.hedera.com/api/v1/transactions/';
const USDC_TOKEN_ID = '0.0.429274';
const FETCH_TIMEOUT_MS = 5_000;

const ACCOUNT_ID_RE = /^0\.0\.[1-9]\d*$/;
// SDK form carries integer nanoseconds (left-padded below), not a decimal fraction.
const SDK_TXID_RE = /^(0\.0\.[1-9]\d*)@(\d+)\.(\d{1,9})$/;
const DASH_TXID_RE = /^(0\.0\.[1-9]\d*)-(\d+)-(\d{9})$/;
const CONSENSUS_TS_RE = /^\d+\.\d{9}$/;

export function normalizeHederaTransactionId(transactionId: string): string {
  const dash = DASH_TXID_RE.exec(transactionId);
  if (dash) return `${dash[1]}-${dash[2]}-${dash[3]}`;
  const sdk = SDK_TXID_RE.exec(transactionId);
  if (sdk) return `${sdk[1]}-${sdk[2]}-${sdk[3].padStart(9, '0')}`;
  throw new TypeError(`Malformed Hedera transaction ID: ${JSON.stringify(transactionId)}`);
}

function validateExpected(expected: ExpectedHederaPayment): void {
  if (!ACCOUNT_ID_RE.test(expected.payerAccountId)) {
    throw new TypeError(`Malformed payer account ID: ${JSON.stringify(expected.payerAccountId)}`);
  }
  if (!ACCOUNT_ID_RE.test(expected.payeeAccountId)) {
    throw new TypeError(`Malformed payee account ID: ${JSON.stringify(expected.payeeAccountId)}`);
  }
  if (expected.payerAccountId === expected.payeeAccountId) {
    throw new TypeError('Payer and payee must be distinct accounts');
  }
  if (typeof expected.amountMicros !== 'bigint' || expected.amountMicros <= 0n) {
    throw new TypeError('amountMicros must be a positive bigint');
  }
  if (expected.amountMicros > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new TypeError('amountMicros exceeds the safe integer range of Mirror Node JSON numbers');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Exact signed match on one entry: right asset, not an approval, right account,
// right integer amount. Anything else on the entry list fails the match.
const matchesTransfer = (entry: unknown, account: string, amount: number): boolean =>
  isRecord(entry) &&
  entry.token_id === USDC_TOKEN_ID &&
  entry.is_approval === false &&
  entry.account === account &&
  entry.amount === amount;

export async function confirmHederaPayment(
  transactionId: string,
  expected: ExpectedHederaPayment,
  fetcher: typeof fetch = fetch
): Promise<ConfirmedHederaPayment | null> {
  // Validate all trusted inputs before any network access.
  const normalized = normalizeHederaTransactionId(transactionId);
  validateExpected(expected);

  const url = `${MIRROR_BASE}${encodeURIComponent(normalized)}?nonce=0&scheduled=false`;
  const response = await fetcher(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    redirect: 'error',
  });

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Mirror Node error: HTTP ${response.status}`);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error('Malformed mirror response: body is not JSON');
  }
  if (!isRecord(body) || !Array.isArray(body.transactions)) {
    throw new Error('Malformed mirror response: transactions list missing');
  }

  // Top-level rows only: nonce 0, unscheduled, matching ID, crypto transfer.
  // Child rows and failed duplicate records are ignored; exactly one SUCCESS
  // row may match or nothing is confirmed. The transaction ID account is the
  // facilitator fee payer — the token payer is read only from token_transfers.
  const matching = body.transactions.filter((row): row is Record<string, unknown> => {
    if (!isRecord(row)) throw new Error('Malformed mirror response: transaction row');
    return (
      row.nonce === 0 &&
      row.scheduled === false &&
      row.transaction_id === normalized &&
      row.name === 'CRYPTOTRANSFER'
    );
  });
  const successful = matching.filter((row) => row.result === 'SUCCESS');
  if (successful.length !== 1) return null;

  const row = successful[0];
  if (typeof row.consensus_timestamp !== 'string' || !CONSENSUS_TS_RE.test(row.consensus_timestamp)) {
    throw new Error('Malformed mirror response: bad consensus_timestamp');
  }
  if (!Array.isArray(row.token_transfers)) {
    throw new Error('Malformed mirror response: token_transfers missing');
  }
  const transfers: unknown[] = row.token_transfers;
  if (transfers.length !== 2) return null;

  const amount = Number(expected.amountMicros);
  const hasDebit = transfers.some((t) => matchesTransfer(t, expected.payerAccountId, -amount));
  const hasCredit = transfers.some((t) => matchesTransfer(t, expected.payeeAccountId, amount));
  if (!hasDebit || !hasCredit) return null;

  return {
    payerAccountId: expected.payerAccountId,
    payeeAccountId: expected.payeeAccountId,
    amountMicros: expected.amountMicros,
    transactionId: normalized,
    consensusTimestamp: row.consensus_timestamp,
  };
}
