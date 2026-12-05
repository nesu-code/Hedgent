import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AccountId,
  PrivateKey,
  Timestamp,
  TokenId,
  TransactionId,
  TransferTransaction,
} from '@hiero-ledger/sdk';
import { exactUsdcTerms, readSignedPayment } from '../src/payments/x402.js';

// Offline wire roundtrip: build a real SDK TransferTransaction, freeze and
// sign locally (no network — node ids and transaction id are set explicitly),
// wrap it in a PAYMENT-SIGNATURE header and run the strict server-side reader.
// This exercises Transaction.fromBytes decoding, the instanceof check, the
// facilitator fee-payer account assertion, scheduled/nonce rejection surface,
// and SDK-form transaction ID normalization end to end.
test('strict reader accepts a locally frozen/signed transfer and normalizes its id', async () => {
  const feePayer = AccountId.fromString('0.0.7162784');
  const validStart = new Timestamp(1_699_564_800, 123);
  const txId = new TransactionId(feePayer, validStart);

  const tx = new TransferTransaction()
    .setTransactionId(txId)
    .setNodeAccountIds([AccountId.fromString('0.0.3')])
    .addTokenTransfer(TokenId.fromString('0.0.429274'), AccountId.fromString('0.0.7326075'), -250_000)
    .addTokenTransfer(TokenId.fromString('0.0.429274'), AccountId.fromString('0.0.8011510'), 250_000)
    .freeze();

  const key = PrivateKey.fromStringECDSA('0000000000000000000000000000000000000000000000000000000000000001');
  const signed = await tx.sign(key);
  const base64 = Buffer.from(signed.toBytes()).toString('base64');

  const terms = exactUsdcTerms('0.0.8011510', 250_000n);
  const resourceUrl = 'http://localhost:3001/v1/inference/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const headerObj = {
    x402Version: 2,
    resource: { url: resourceUrl, description: 'Hedgent paid resource', mimeType: 'application/json' },
    accepted: terms,
    payload: { transaction: base64 },
  };
  const header = Buffer.from(JSON.stringify(headerObj), 'utf8').toString('base64');

  const parsed = readSignedPayment(header, resourceUrl, terms);
  assert.equal(parsed.transactionId, '0.0.7162784-1699564800-000000123', 'sdk form normalized to dash form with padded nanos');
  assert.ok(parsed.payload);
});

test('strict reader rejects a tampered fee payer account', async () => {
  const wrongPayer = AccountId.fromString('0.0.7326075');
  const txId = new TransactionId(wrongPayer, new Timestamp(1_699_564_800, 123));
  const tx = new TransferTransaction()
    .setTransactionId(txId)
    .setNodeAccountIds([AccountId.fromString('0.0.3')])
    .addTokenTransfer(TokenId.fromString('0.0.429274'), AccountId.fromString('0.0.7326075'), -250_000)
    .addTokenTransfer(TokenId.fromString('0.0.429274'), AccountId.fromString('0.0.8011510'), 250_000)
    .freeze();
  const key = PrivateKey.fromStringECDSA('0000000000000000000000000000000000000000000000000000000000000001');
  const base64 = Buffer.from((await tx.sign(key)).toBytes()).toString('base64');
  const terms = exactUsdcTerms('0.0.8011510', 250_000n);
  const resourceUrl = 'http://localhost:3001/v1/inference/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const header = Buffer.from(
    JSON.stringify({
      x402Version: 2,
      resource: { url: resourceUrl, description: 'Hedgent paid resource', mimeType: 'application/json' },
      accepted: terms,
      payload: { transaction: base64 },
    }),
    'utf8'
  ).toString('base64');
  assert.throws(() => readSignedPayment(header, resourceUrl, terms), /fee payer/);
});
