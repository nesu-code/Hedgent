import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openState, inWriteTransaction, startPayment, markConfirmed, markRunning, completeInference } from '../src/state/db.js';
import {
  initHedgeStore,
  claimHedgeRun,
  reserveRun,
  recordDecision,
  recordRejection,
  recordSubmission,
  readRun,
  reserveAction,
  recordActionSubmission,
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
    startPayment(db, {
      txId: TX,
      kind: 'inference',
      resourceId: JOB,
      payer: '0.0.7326075',
      payee: '0.0.8011510',
      amountMicros: 250_000n,
    });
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

test('claim requires a fulfilled inference payment with usage present', () => {
  const db = memDb();
  assert.equal(claimHedgeRun(db, claim), false, 'no payment row at all');
  fulfilledPayment(db);
  assert.equal(claimHedgeRun(db, claim), true);
});

test('decision flow: RESERVED decision updates in place, HOLD only from DECIDING', () => {
  const db = memDb();
  fulfilledPayment(db);
  claimHedgeRun(db, claim);

  // LONG/SHORT decision before reserve must fail (no RESERVED row)
  assert.throws(() => recordDecision(db, JOB, { side: 'LONG', reason: 'x', anchorJson: '{}' }), /decision record failed/);

  assert.equal(reserveRun(db, JOB, { units: 10n, totalMicros: 5000n, quoteNonce: '7' }), true);
  recordDecision(db, JOB, { side: 'LONG', reason: 'costs trending up', anchorJson: '{"topicId":"0.0.1","sequence":"3","transactionId":"t"}' });
  const run = readRun(db, JOB);
  assert.equal(run?.state, 'RESERVED', 'state machine never goes backwards');
  assert.equal(run?.side, 'LONG');
  assert.equal(run?.reason, 'costs trending up');
});

test('rejection with decision preserves model output via COALESCE, never fakes HOLD', () => {
  const db = memDb();
  fulfilledPayment(db);
  claimHedgeRun(db, claim);
  reserveRun(db, JOB, { units: 10n, totalMicros: 5000n, quoteNonce: '7' });
  recordRejection(db, JOB, 'inputs changed after HCS anchoring', { side: 'SHORT', reason: 'model said short' });
  const run = readRun(db, JOB);
  assert.equal(run?.state, 'REJECTED');
  assert.equal(run?.side, 'SHORT');
  assert.equal(run?.reason, 'model said short');
  assert.equal(run?.error, 'inputs changed after HCS anchoring');
});

test('global active lock: one active run blocks any other series, blocked by active action', () => {
  const db = memDb();
  fulfilledPayment(db);
  claimHedgeRun(db, claim);

  // second payment, different series — blocked while first is DECIDING
  inWriteTransaction(db, () => {
    startPayment(db, {
      txId: '0.0.7162784-1699564800-000000999',
      kind: 'inference',
      resourceId: 'job-2',
      payer: '0.0.7326075',
      payee: '0.0.8011510',
      amountMicros: 250_000n,
    });
  });
  markConfirmed(db, '0.0.7162784-1699564800-000000999', '1699564800.000000999');
  markRunning(db, '0.0.7162784-1699564800-000000999');
  completeInference(db, '0.0.7162784-1699564800-000000999', 1, 1, 1_700_000_001);
  assert.equal(claimHedgeRun(db, { ...claim, paymentTx: '0.0.7162784-1699564800-000000999', jobId: 'job-2', seriesId: 'other-series' }), false);
});

test('market actions: reservation blocked while another action active; CAS RESERVED->SUBMITTED', () => {
  const db = memDb();
  const expected = JSON.stringify({ kind: 'settle', market: '0xabc', evidenceHash: '0xdef', indexE6: '1000000', observedAt: 123 });
  assert.equal(reserveAction(db, 'settle:s1', 'settle', expected), true);
  assert.equal(reserveAction(db, 'settle:s1', 'settle', expected), false, 'same key blocked');
  assert.equal(reserveAction(db, 'redeem:j1', 'redeem', expected), false, 'active action blocks admission');

  recordActionSubmission(db, 'settle:s1', '0x' + 'ff'.repeat(32), 3);
  // still active in SUBMITTED: hedge claim blocked too
  fulfilledPayment(db);
  assert.equal(claimHedgeRun(db, claim), false, 'active market action blocks hedge admission');
});

test('recordSubmission CAS only fires from RESERVED', () => {
  const db = memDb();
  fulfilledPayment(db);
  claimHedgeRun(db, claim);
  assert.throws(() => recordSubmission(db, JOB, '0x' + 'ff'.repeat(32), 0), /submission record failed/);
  reserveRun(db, JOB, { units: 1n, totalMicros: 1n, quoteNonce: '1' });
  recordSubmission(db, JOB, '0x' + 'ff'.repeat(32), 0);
  assert.throws(() => recordSubmission(db, JOB, '0x' + 'ff'.repeat(32), 0), /submission record failed/);
});
