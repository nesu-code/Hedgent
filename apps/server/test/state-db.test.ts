import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  openState,
  inWriteTransaction,
  readPayment,
  startPayment,
  markConfirmed,
  markRunning,
  completeInference,
} from '../src/state/db.js';

function memDb() {
  return openState(':memory:');
}

const base = {
  txId: '0.0.7162784-1699564800-000000123',
  kind: 'inference' as const,
  resourceId: 'job-1',
  payer: '0.0.7326075',
  payee: '0.0.8011510',
  amountMicros: 250_000n,
};

test('startPayment inserts once and ignores conflicting duplicates', () => {
  const db = memDb();
  assert.equal(startPayment(db, base), true, 'first insert wins');
  assert.equal(startPayment(db, base), false, 'same tx ignored');
  assert.equal(startPayment(db, { ...base, txId: '0.0.7162784-1699564800-000000999' }), false, 'same job ignored');
  const row = readPayment(db, 'inference', 'job-1');
  assert.equal(row?.state, 'SETTLING');
  assert.equal(row?.txId, base.txId, 'losing claim never overwrites');
  assert.equal(row?.amountMicros, 250_000n);
});

test('state machine CAS transitions only fire from the expected state', () => {
  const db = memDb();
  startPayment(db, base);

  assert.equal(markRunning(db, base.txId), false, 'cannot run before confirmation');
  assert.equal(completeInference(db, base.txId, 1, 1, 0), false, 'cannot fulfill before running');

  assert.equal(markConfirmed(db, base.txId, '1699564800.000000123'), true);
  assert.equal(markConfirmed(db, base.txId, '1699564800.000000123'), false, 'no double confirm');

  assert.equal(markRunning(db, base.txId), true);
  assert.equal(markRunning(db, base.txId), false, 'only one winner runs');

  assert.equal(completeInference(db, base.txId, 10, 20, 1_700_000_000), true);
  assert.equal(completeInference(db, base.txId, 10, 20, 1_700_000_000), false);

  const row = readPayment(db, 'inference', 'job-1');
  assert.equal(row?.state, 'FULFILLED');
  assert.equal(row?.inputTokens, 10);
  assert.equal(row?.outputTokens, 20);
  assert.equal(row?.fulfilledAt, 1_700_000_000);
  assert.equal(row?.consensusTimestamp, '1699564800.000000123');
});

test('inWriteTransaction rolls back on throw and commits on success', () => {
  const db = memDb();
  assert.throws(() =>
    inWriteTransaction(db, () => {
      startPayment(db, base);
      throw new Error('boom');
    })
  );
  assert.equal(readPayment(db, 'inference', 'job-1'), null, 'rolled back');

  inWriteTransaction(db, () => {
    startPayment(db, base);
  });
  assert.equal(readPayment(db, 'inference', 'job-1')?.state, 'SETTLING', 'committed');
});

test('snapshot rows share the table with buyer-scoped resource ids', () => {
  const db = memDb();
  const snapshot = { ...base, kind: 'snapshot' as const, resourceId: 'round7:0.0.7326075' };
  assert.equal(startPayment(db, snapshot), true);
  assert.equal(readPayment(db, 'snapshot', 'round7:0.0.7326075')?.payer, base.payer);
});
