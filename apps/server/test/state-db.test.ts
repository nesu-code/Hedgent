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
  completeAdviceSale,
  readAdviceBody,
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

test('advice kind: a pre-advice database is migrated in place, keeping rows and referencing tables', async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { DatabaseSync } = await import('node:sqlite');
  const file = `${mkdtempSync(`${tmpdir()}/hedgent-mig-`)}/old.sqlite`;
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE payments (
    tx_id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('inference','snapshot')),
    resource_id TEXT NOT NULL, payer TEXT NOT NULL, payee TEXT NOT NULL,
    amount_micros INTEGER NOT NULL CHECK(amount_micros > 0),
    state TEXT NOT NULL CHECK(state IN ('SETTLING','CONFIRMED','RUNNING','FULFILLED')),
    consensus_timestamp TEXT, input_tokens INTEGER, output_tokens INTEGER, fulfilled_at INTEGER,
    UNIQUE(kind, resource_id)) STRICT`);
  old.exec(`CREATE TABLE child (payment_tx TEXT PRIMARY KEY REFERENCES payments(tx_id)) STRICT`);
  old.exec(`INSERT INTO payments (tx_id, kind, resource_id, payer, payee, amount_micros, state) VALUES ('t1','snapshot','r','0.0.1','0.0.2',5,'SETTLING')`);
  old.exec(`INSERT INTO child VALUES ('t1')`);
  old.close();

  const db = openState(file);
  assert.equal(readPayment(db, 'snapshot', 'r')?.amountMicros, 5n);
  assert.equal(startPayment(db, { ...base, kind: 'advice', resourceId: 'h:0.0.7326075' }), true);
  assert.equal((db.prepare('SELECT count(*) AS n FROM child').get() as { n: number }).n, 1);
  assert.throws(() => db.prepare(`INSERT INTO child VALUES ('missing')`).run(), /FOREIGN KEY/);
});

test('completeAdviceSale: once only, stores the body, nulls tokens without a model call', () => {
  const db = memDb();
  startPayment(db, { ...base, kind: 'advice', resourceId: 'h:0.0.7326075' });
  assert.equal(completeAdviceSale(db, base.txId, '1.2', 10, '{"a":1}', null), true);
  assert.equal(completeAdviceSale(db, base.txId, '1.2', 11, '{"a":2}', null), false);
  assert.equal(readAdviceBody(db, base.txId), '{"a":1}');
  const row = readPayment(db, 'advice', 'h:0.0.7326075');
  assert.equal(row?.state, 'FULFILLED');
  assert.equal(row?.inputTokens, null);
});
