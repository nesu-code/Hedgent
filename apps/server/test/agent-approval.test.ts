import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openState, inWriteTransaction, startPayment, markConfirmed, markRunning, completeInference } from '../src/state/db.js';
import {
  initHedgeStore,
  claimHedgeRun,
  recordRejection,
  recordPendingApproval,
  approveRun,
  denyRun,
  reserveApprovedRun,
  committedSpendMicros,
  readRun,
} from '../src/agent/store.js';

const TX = '0.0.7162784-1699564800-000000123';
const JOB = 'job-1';
const SERIES = 'hedgent-ai-cost-v1';

function memDb() {
  const db = openState(':memory:');
  initHedgeStore(db);
  return db;
}

function fulfilledPayment(db: ReturnType<typeof openState>) {
  inWriteTransaction(db, () => {
    startPayment(db, { txId: TX, kind: 'inference', resourceId: JOB, payer: '0.0.7326075', payee: '0.0.8011510', amountMicros: 250_000n });
  });
  markConfirmed(db, TX, '1699564800.000000123');
  markRunning(db, TX);
  completeInference(db, TX, 10, 20, 1_700_000_000);
}

const claim = {
  paymentTx: TX,
  jobId: JOB,
  seriesId: SERIES,
  evidenceHash: '0x' + 'aa'.repeat(32),
  manifestHash: '0x' + 'bb'.repeat(32),
  marketAddress: '0x' + '11'.repeat(20),
  taker: '0x' + '22'.repeat(20),
  maker: '0x' + '33'.repeat(20),
};

function pending(db: ReturnType<typeof memDb>) {
  fulfilledPayment(db);
  assert.equal(claimHedgeRun(db, claim), true);
  recordPendingApproval(db, JOB, { side: 'LONG', reason: 'r', units: 5n, totalMicros: 500_000n, quoteNonce: '9', anchorJson: '{}' });
}

test('approval: pending holds no budget and no lock, approve is idempotent, only valid from pending', () => {
  const db = memDb();
  pending(db);
  const run = readRun(db, JOB)!;
  assert.equal(run.state, 'PENDING_APPROVAL');
  assert.equal(run.units, 5n);
  assert.equal(committedSpendMicros(db, SERIES), 0n);
  assert.equal(reserveApprovedRun(db, JOB), false, 'not approved yet');
  assert.equal(approveRun(db, JOB), 'approved');
  assert.equal(approveRun(db, JOB), 'already_approved');
  assert.throws(() => approveRun(db, 'missing'));
  assert.equal(claimHedgeRun(db, claim), false, 'job is never freed for replay');
});

test('approval: approved run reserves once keeping the decided size, then cannot be approved or denied', () => {
  const db = memDb();
  pending(db);
  approveRun(db, JOB);
  assert.equal(reserveApprovedRun(db, JOB), true);
  assert.equal(reserveApprovedRun(db, JOB), false);
  const run = readRun(db, JOB)!;
  assert.equal(run.state, 'RESERVED');
  assert.equal(run.totalMicros, 500_000n);
  assert.equal(committedSpendMicros(db, SERIES), 500_000n);
  assert.throws(() => denyRun(db, JOB));
  assert.throws(() => approveRun(db, JOB));
});

test('approval: reservation blocked while another run is active; rejecting an APPROVED run is terminal', () => {
  const db = memDb();
  pending(db);
  approveRun(db, JOB);
  inWriteTransaction(db, () => {
    db.prepare(
      `INSERT INTO payments (tx_id, kind, resource_id, payer, payee, amount_micros, state) VALUES ('other','inference','job-2','p','q',1,'FULFILLED')`
    ).run();
    db.prepare(
      `INSERT INTO hedge_runs (payment_tx, job_id, series_id, evidence_hash, manifest_hash, market_address, taker, maker, state, created_at)
       VALUES ('other','job-2',?,'e','m','a','t','mk','DECIDING',1)`
    ).run(SERIES);
  });
  assert.equal(reserveApprovedRun(db, JOB), false);
  recordRejection(db, JOB, 'quote changed');
  assert.equal(readRun(db, JOB)!.state, 'REJECTED');
});

test('deny: pending or approved becomes REJECTED human denied, idempotent, invalid states throw', () => {
  const db = memDb();
  pending(db);
  assert.equal(denyRun(db, JOB), 'denied');
  const run = readRun(db, JOB)!;
  assert.equal(run.state, 'REJECTED');
  assert.equal(run.error, 'human denied');
  assert.equal(denyRun(db, JOB), 'already_denied');
  assert.throws(() => approveRun(db, JOB), 'denied job cannot be approved');

  const db2 = memDb();
  pending(db2);
  approveRun(db2, JOB);
  assert.equal(denyRun(db2, JOB), 'denied');

  const db3 = memDb();
  fulfilledPayment(db3);
  claimHedgeRun(db3, claim);
  assert.throws(() => approveRun(db3, JOB), 'DECIDING cannot be approved');
  assert.throws(() => denyRun(db3, JOB), 'DECIDING cannot be denied');
  recordRejection(db3, JOB, 'some guard');
  assert.throws(() => denyRun(db3, JOB), 'other rejection is not a human denial');
});
