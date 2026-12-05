import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export type PaymentKind = 'inference' | 'snapshot';
export type PaymentState = 'SETTLING' | 'CONFIRMED' | 'RUNNING' | 'FULFILLED';

export interface PaymentRow {
  txId: string;
  kind: PaymentKind;
  resourceId: string;
  payer: string;
  payee: string;
  amountMicros: bigint;
  state: PaymentState;
  consensusTimestamp: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  fulfilledAt: number | null;
}

const SCHEMA = `CREATE TABLE IF NOT EXISTS payments (
  tx_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('inference','snapshot')),
  resource_id TEXT NOT NULL,
  payer TEXT NOT NULL,
  payee TEXT NOT NULL,
  amount_micros INTEGER NOT NULL CHECK(amount_micros > 0),
  state TEXT NOT NULL CHECK(state IN ('SETTLING','CONFIRMED','RUNNING','FULFILLED')),
  consensus_timestamp TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  fulfilled_at INTEGER,
  UNIQUE(kind, resource_id)
) STRICT`;

export function openState(dbPath: string): DatabaseSync {
  mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(SCHEMA);
  return db;
}

/** Synchronous write transaction: no awaits inside `action`, ever. */
export function inWriteTransaction<T>(db: DatabaseSync, action: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

interface RawRow {
  tx_id: string;
  kind: string;
  resource_id: string;
  payer: string;
  payee: string;
  amount_micros: number | bigint;
  state: string;
  consensus_timestamp: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  fulfilled_at: number | null;
}

function toPaymentRow(raw: RawRow): PaymentRow {
  return {
    txId: raw.tx_id,
    kind: raw.kind as PaymentKind,
    resourceId: raw.resource_id,
    payer: raw.payer,
    payee: raw.payee,
    amountMicros: BigInt(raw.amount_micros),
    state: raw.state as PaymentState,
    consensusTimestamp: raw.consensus_timestamp,
    inputTokens: raw.input_tokens,
    outputTokens: raw.output_tokens,
    fulfilledAt: raw.fulfilled_at,
  };
}

export function readPayment(db: DatabaseSync, kind: PaymentKind, resourceId: string): PaymentRow | null {
  const stmt = db.prepare('SELECT * FROM payments WHERE kind = ? AND resource_id = ?');
  const row = stmt.get(kind, resourceId) as RawRow | undefined;
  return row ? toPaymentRow(row) : null;
}

export function readPaymentByTx(db: DatabaseSync, txId: string): PaymentRow | null {
  const stmt = db.prepare('SELECT * FROM payments WHERE tx_id = ?');
  const row = stmt.get(txId) as RawRow | undefined;
  return row ? toPaymentRow(row) : null;
}

/** Insert-or-ignore on key conflicts only: returns true only for the winning
 * insert. Unlike INSERT OR IGNORE, a CHECK violation still throws instead of
 * being silently swallowed. */
export function startPayment(
  db: DatabaseSync,
  row: Pick<PaymentRow, 'txId' | 'kind' | 'resourceId' | 'payer' | 'payee' | 'amountMicros'>
): boolean {
  const stmt = db.prepare(
    `INSERT INTO payments (tx_id, kind, resource_id, payer, payee, amount_micros, state)
     VALUES (?, ?, ?, ?, ?, ?, 'SETTLING') ON CONFLICT DO NOTHING`
  );
  const result = stmt.run(row.txId, row.kind, row.resourceId, row.payer, row.payee, row.amountMicros);
  return Number(result.changes) === 1;
}

/** CAS SETTLING -> CONFIRMED recording the consensus timestamp. */
export function markConfirmed(db: DatabaseSync, txId: string, consensusTimestamp: string): boolean {
  const stmt = db.prepare(
    `UPDATE payments SET state = 'CONFIRMED', consensus_timestamp = ?
     WHERE tx_id = ? AND state = 'SETTLING'`
  );
  return Number(stmt.run(consensusTimestamp, txId).changes) === 1;
}

/** CAS CONFIRMED -> RUNNING: only the winner may call the provider. */
export function markRunning(db: DatabaseSync, txId: string): boolean {
  const stmt = db.prepare(`UPDATE payments SET state = 'RUNNING' WHERE tx_id = ? AND state = 'CONFIRMED'`);
  return Number(stmt.run(txId).changes) === 1;
}

/** Writes FULFILLED only from RUNNING, recording usage and fulfillment time. */
/**
 * CAS SETTLING -> FULFILLED for snapshot sales only: records consensus
 * timestamp and fulfillment time. There is no token usage for an artifact
 * sale — never write fake usage here.
 */
export function completeSnapshotSale(db: DatabaseSync, txId: string, consensusTimestamp: string, fulfilledAt: number): boolean {
  const result = db
    .prepare(
      `UPDATE payments SET state = 'FULFILLED', consensus_timestamp = ?, fulfilled_at = ?
       WHERE tx_id = ? AND kind = 'snapshot' AND state = 'SETTLING'`
    )
    .run(consensusTimestamp, fulfilledAt, txId);
  return Number(result.changes) === 1;
}

export function completeInference(
  db: DatabaseSync,
  txId: string,
  inputTokens: number,
  outputTokens: number,
  fulfilledAt: number
): boolean {
  const stmt = db.prepare(
    `UPDATE payments SET state = 'FULFILLED', input_tokens = ?, output_tokens = ?, fulfilled_at = ?
     WHERE tx_id = ? AND state = 'RUNNING'`
  );
  return Number(stmt.run(inputTokens, outputTokens, fulfilledAt, txId).changes) === 1;
}
