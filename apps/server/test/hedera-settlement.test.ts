import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  confirmHederaPayment,
  normalizeHederaTransactionId,
  type ExpectedHederaPayment,
} from '../src/payments/hedera-settlement.js';

const PAYER = '0.0.7326075';
const PAYEE = '0.0.8011510';
const AMOUNT = 250_000n;
const TXID_DASH = '0.0.7162784-1699564800-000000123';
const CONSENSUS = '1699564800.000000123';

const expected: ExpectedHederaPayment = {
  payerAccountId: PAYER,
  payeeAccountId: PAYEE,
  amountMicros: AMOUNT,
};

function transferRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    transaction_id: TXID_DASH,
    consensus_timestamp: CONSENSUS,
    name: 'CRYPTOTRANSFER',
    result: 'SUCCESS',
    nonce: 0,
    scheduled: false,
    token_transfers: [
      { token_id: '0.0.429274', account: PAYER, amount: -250_000, is_approval: false },
      { token_id: '0.0.429274', account: PAYEE, amount: 250_000, is_approval: false },
    ],
    transfers: [],
    ...overrides,
  };
}

function mirrorResponse(rows: unknown[]): { body: unknown; status: number } {
  return { body: { transactions: rows }, status: 200 };
}

function fakeFetch(result: { body: unknown; status: number }): {
  fetcher: typeof fetch;
  calls: string[];
} {
  const calls: string[] = [];
  const fetcher = (async (input: unknown) => {
    calls.push(String(input));
    return {
      ok: result.status >= 200 && result.status < 300,
      status: result.status,
      json: async () => result.body,
    } as Response;
  }) as typeof fetch;
  return { fetcher, calls };
}

function okFetchWith(rows: unknown[]) {
  return fakeFetch(mirrorResponse(rows));
}

// ---------- transaction ID normalization ----------

test('normalizes canonical dash form unchanged', () => {
  assert.equal(normalizeHederaTransactionId(TXID_DASH), TXID_DASH);
});

test('normalizes SDK @ form with left-padded integer nanos', () => {
  assert.equal(normalizeHederaTransactionId('0.0.7162784@1699564800.123'), TXID_DASH);
  assert.equal(
    normalizeHederaTransactionId('0.0.7162784@1699564800.000000123'),
    '0.0.7162784-1699564800-000000123'
  );
});

test('rejects malformed transaction IDs before any fetch', async () => {
  for (const bad of ['', '0.0.0@1.1', '0.0.7326075@1699564800.', 'abc', '0.0.7326075-1-123', '0.0.07@1.1']) {
    assert.throws(() => normalizeHederaTransactionId(bad), TypeError);
    const { fetcher, calls } = okFetchWith([transferRow()]);
    await assert.rejects(confirmHederaPayment(bad, expected, fetcher), TypeError);
    assert.equal(calls.length, 0, 'no network access on invalid input');
  }
});

// ---------- trusted input validation ----------

test('rejects invalid expected inputs before any fetch', async () => {
  const cases: [string, ExpectedHederaPayment][] = [
    ['bad payer format', { ...expected, payerAccountId: 'abc' }],
    ['bad payee format', { ...expected, payeeAccountId: '0.0.0' }],
    ['payer equals payee', { ...expected, payeeAccountId: PAYER }],
    ['zero amount', { ...expected, amountMicros: 0n }],
    ['negative amount', { ...expected, amountMicros: -5n }],
    ['unsafe amount', { ...expected, amountMicros: BigInt(Number.MAX_SAFE_INTEGER) + 1n }],
  ];
  for (const [label, input] of cases) {
    const { fetcher, calls } = okFetchWith([transferRow()]);
    await assert.rejects(confirmHederaPayment(TXID_DASH, input, fetcher), TypeError, label);
    assert.equal(calls.length, 0, `no fetch for ${label}`);
  }
});

// ---------- happy paths ----------

test('confirms an exact matching settlement', async () => {
  const { fetcher, calls } = okFetchWith([transferRow()]);
  const result = await confirmHederaPayment(TXID_DASH, expected, fetcher);
  assert.deepEqual(result, {
    payerAccountId: PAYER,
    payeeAccountId: PAYEE,
    amountMicros: AMOUNT,
    transactionId: TXID_DASH,
    consensusTimestamp: CONSENSUS,
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /testnet\.mirrornode\.hedera\.com/);
  assert.match(calls[0], /nonce=0&scheduled=false/);
  assert.match(calls[0], /0\.0\.7162784-1699564800-000000123/);
});

test('accepts SDK @ form input against dash-form mirror row', async () => {
  const { fetcher } = okFetchWith([transferRow()]);
  const result = await confirmHederaPayment('0.0.7162784@1699564800.123', expected, fetcher);
  assert.equal(result?.transactionId, TXID_DASH);
});

test('tolerates a failed duplicate row and non-matching rows', async () => {
  const failed = transferRow({ result: 'INSUFFICIENT_PAYER_BALANCE' });
  const otherId = transferRow({ transaction_id: '0.0.7326075-1699564800-000000999' });
  const childRow = transferRow({ nonce: 1 });
  const scheduled = transferRow({ scheduled: true });
  const wrongType = transferRow({ name: 'TOKENMINT' });
  const { fetcher } = okFetchWith([failed, otherId, childRow, scheduled, wrongType, transferRow()]);
  const result = await confirmHederaPayment(TXID_DASH, expected, fetcher);
  assert.equal(result?.transactionId, TXID_DASH);
});

// ---------- mismatch table: confirm nothing ----------

const mismatchCases: [string, Record<string, unknown>][] = [
  ['wrong asset', { token_transfers: [
    { token_id: '0.0.999999', account: PAYER, amount: -250_000, is_approval: false },
    { token_id: '0.0.429274', account: PAYEE, amount: 250_000, is_approval: false },
  ] }],
  ['wrong payee', { token_transfers: [
    { token_id: '0.0.429274', account: PAYER, amount: -250_000, is_approval: false },
    { token_id: '0.0.429274', account: '0.0.111111', amount: 250_000, is_approval: false },
  ] }],
  ['wrong payer', { token_transfers: [
    { token_id: '0.0.429274', account: '0.0.111111', amount: -250_000, is_approval: false },
    { token_id: '0.0.429274', account: PAYEE, amount: 250_000, is_approval: false },
  ] }],
  ['wrong amount', { token_transfers: [
    { token_id: '0.0.429274', account: PAYER, amount: -249_999, is_approval: false },
    { token_id: '0.0.429274', account: PAYEE, amount: 249_999, is_approval: false },
  ] }],
  ['wrong sign direction', { token_transfers: [
    { token_id: '0.0.429274', account: PAYER, amount: 250_000, is_approval: false },
    { token_id: '0.0.429274', account: PAYEE, amount: -250_000, is_approval: false },
  ] }],
  ['unsafe integer amount', { token_transfers: [
    { token_id: '0.0.429274', account: PAYER, amount: Number.MAX_SAFE_INTEGER + 1, is_approval: false },
    { token_id: '0.0.429274', account: PAYEE, amount: 250_000, is_approval: false },
  ] }],
  ['non-integer amount', { token_transfers: [
    { token_id: '0.0.429274', account: PAYER, amount: -250_000.5, is_approval: false },
    { token_id: '0.0.429274', account: PAYEE, amount: 250_000.5, is_approval: false },
  ] }],
  ['approved transfer', { token_transfers: [
    { token_id: '0.0.429274', account: PAYER, amount: -250_000, is_approval: true },
    { token_id: '0.0.429274', account: PAYEE, amount: 250_000, is_approval: false },
  ] }],
  ['missing approval flag', { token_transfers: [
    { token_id: '0.0.429274', account: PAYER, amount: -250_000 },
    { token_id: '0.0.429274', account: PAYEE, amount: 250_000, is_approval: false },
  ] }],
  ['extra transfer row', { token_transfers: [
    { token_id: '0.0.429274', account: PAYER, amount: -250_000, is_approval: false },
    { token_id: '0.0.429274', account: PAYEE, amount: 250_000, is_approval: false },
    { token_id: '0.0.429274', account: PAYEE, amount: 1, is_approval: false },
  ] }],
  ['single transfer row', { token_transfers: [
    { token_id: '0.0.429274', account: PAYEE, amount: 250_000, is_approval: false },
  ] }],
];

for (const [label, overrides] of mismatchCases) {
  test(`mismatch: ${label}`, async () => {
    const { fetcher } = okFetchWith([transferRow(overrides)]);
    const result = await confirmHederaPayment(TXID_DASH, expected, fetcher);
    assert.equal(result, null);
  });
}

test('duplicate successful records confirm nothing', async () => {
  const { fetcher } = okFetchWith([transferRow(), transferRow()]);
  assert.equal(await confirmHederaPayment(TXID_DASH, expected, fetcher), null);
});

test('no successful record confirms nothing', async () => {
  const { fetcher } = okFetchWith([transferRow({ result: 'INSUFFICIENT_PAYER_BALANCE' })]);
  assert.equal(await confirmHederaPayment(TXID_DASH, expected, fetcher), null);
});

test('empty transaction list confirms nothing', async () => {
  const { fetcher } = okFetchWith([]);
  assert.equal(await confirmHederaPayment(TXID_DASH, expected, fetcher), null);
});

test('malformed consensus timestamp throws, never near-matches', async () => {
  const { fetcher } = okFetchWith([transferRow({ consensus_timestamp: '1699564800.123' })]);
  await assert.rejects(confirmHederaPayment(TXID_DASH, expected, fetcher), /consensus/);
});

// ---------- upstream failures ----------

test('404 returns null (unconfirmed)', async () => {
  const { fetcher } = fakeFetch({ body: {}, status: 404 });
  assert.equal(await confirmHederaPayment(TXID_DASH, expected, fetcher), null);
});

test('503 and other upstream errors throw', async () => {
  for (const status of [500, 503, 429]) {
    const { fetcher } = fakeFetch({ body: {}, status });
    await assert.rejects(confirmHederaPayment(TXID_DASH, expected, fetcher), /HTTP/);
  }
});

test('malformed response schema throws', async () => {
  for (const body of [null, 'x', {}, { transactions: 'nope' }, { transactions: [null] }]) {
    const { fetcher } = fakeFetch({ body, status: 200 });
    await assert.rejects(confirmHederaPayment(TXID_DASH, expected, fetcher), /[Mm]alformed/);
  }
});
