import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { initHedgeStore } from '../src/agent/store.js';

const LEGACY = `CREATE TABLE hedge_runs (
  payment_tx TEXT PRIMARY KEY, job_id TEXT NOT NULL UNIQUE, series_id TEXT NOT NULL, evidence_hash TEXT NOT NULL,
  manifest_hash TEXT NOT NULL, market_address TEXT NOT NULL, taker TEXT NOT NULL, maker TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('DECIDING','HOLD','REJECTED','RESERVED','SUBMITTED','FILLED','REVERTED')),
  side TEXT, reason TEXT, units INTEGER, total_micros INTEGER, quote_nonce TEXT, decision_anchor_json TEXT,
  tx_hash TEXT, tx_nonce INTEGER, filled_at INTEGER, network_fee_tinybars TEXT, gas_fee_wei_decimal TEXT, error TEXT,
  created_at INTEGER NOT NULL
) STRICT`;

test('a database from before the approval guardrail is migrated and keeps its rows', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE payments (tx_id TEXT PRIMARY KEY) STRICT');
  db.exec(LEGACY);
  db.exec("INSERT INTO payments (tx_id) VALUES ('t1')");
  db.prepare("INSERT INTO hedge_runs (payment_tx, job_id, series_id, evidence_hash, manifest_hash, market_address, taker, maker, state, created_at) VALUES ('t1','j1','s','e','m','0xa','0xb','0xc','HOLD',1)").run();
  // Before: the guardrail's state is rejected by the old constraint.
  assert.throws(() => db.prepare("UPDATE hedge_runs SET state = 'PENDING_APPROVAL' WHERE job_id = 'j1'").run());

  initHedgeStore(db);

  assert.equal((db.prepare('SELECT count(*) AS n FROM hedge_runs').get() as { n: number }).n, 1);
  db.prepare("UPDATE hedge_runs SET state = 'PENDING_APPROVAL' WHERE job_id = 'j1'").run();
  assert.equal((db.prepare("SELECT state FROM hedge_runs WHERE job_id = 'j1'").get() as { state: string }).state, 'PENDING_APPROVAL');
  // Idempotent: a second start changes nothing.
  initHedgeStore(db);
  assert.equal((db.prepare('SELECT count(*) AS n FROM hedge_runs').get() as { n: number }).n, 1);
});
