/**
 * Hedge run store. One run per fulfilled inference payment globally (across
 * all series), at most one active run across the whole database — this is a
 * single-market single-signer backend. Budget caps stay series-scoped.
 *
 * Locked states (DECIDING/RESERVED/SUBMITTED) are never auto-cleared: an
 * operator must inspect them. There is no automatic repeat of any job.
 * Admission of both hedge runs and market actions is blocked while any
 * ambiguous market action (RESERVED/SUBMITTED) is outstanding.
 */
import type { DatabaseSync } from 'node:sqlite';
import { inWriteTransaction } from '../state/db.js';
import { isRecord } from '../lib/guards.js';

export type HedgeRunState = 'DECIDING' | 'HOLD' | 'REJECTED' | 'RESERVED' | 'SUBMITTED' | 'FILLED' | 'REVERTED' | 'PENDING_APPROVAL' | 'APPROVED';

export interface HedgeRun {
  paymentTx: string;
  jobId: string;
  seriesId: string;
  evidenceHash: string;
  manifestHash: string;
  marketAddress: string;
  taker: string;
  maker: string;
  state: HedgeRunState;
  side: string | null;
  reason: string | null;
  units: bigint | null;
  totalMicros: bigint | null;
  quoteNonce: string | null;
  decisionAnchorJson: string | null;
  txHash: string | null;
  txNonce: number | null;
  filledAt: number | null;
  networkFeeTinybars: string | null;
  gasFeeWeiDecimal: string | null;
  error: string | null;
}

export type MarketActionState = 'RESERVED' | 'SUBMITTED' | 'CONFIRMED' | 'REVERTED';

export interface MarketAction {
  actionKey: string;
  kind: 'settle' | 'redeem';
  state: MarketActionState;
  expectedJson: string;
  txHash: string | null;
  txNonce: number | null;
  resultJson: string | null;
}

export const HUMAN_DENIED = 'human denied';
const ACTIVE_RUN_STATES = "'DECIDING','RESERVED','SUBMITTED'";
const ACTIVE_ACTION_STATES = "'RESERVED','SUBMITTED'";

/** The hedge_runs columns and checks; `name` lets the migration build the new table beside the old one. */
const hedgeRunsDdl = (name: string) => `CREATE TABLE ${name} (
      payment_tx TEXT PRIMARY KEY REFERENCES payments(tx_id),
      job_id TEXT NOT NULL UNIQUE,
      series_id TEXT NOT NULL,
      evidence_hash TEXT NOT NULL,
      manifest_hash TEXT NOT NULL,
      market_address TEXT NOT NULL,
      taker TEXT NOT NULL,
      maker TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('DECIDING','HOLD','REJECTED','RESERVED','SUBMITTED','FILLED','REVERTED','PENDING_APPROVAL','APPROVED')),
      side TEXT CHECK(side IN ('LONG','SHORT','HOLD') OR side IS NULL),
      reason TEXT,
      units INTEGER CHECK(units IS NULL OR units >= 0),
      total_micros INTEGER CHECK(total_micros IS NULL OR total_micros >= 0),
      quote_nonce TEXT,
      decision_anchor_json TEXT,
      tx_hash TEXT,
      tx_nonce INTEGER,
      filled_at INTEGER,
      network_fee_tinybars TEXT,
      gas_fee_wei_decimal TEXT,
      error TEXT,
      created_at INTEGER NOT NULL
    ) STRICT;`;

export function initHedgeStore(db: DatabaseSync): void {
  db.exec(`
    ${hedgeRunsDdl('IF NOT EXISTS hedge_runs')}
    CREATE TABLE IF NOT EXISTS market_actions (
      action_key TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK(kind IN ('settle','redeem')),
      state TEXT NOT NULL CHECK(state IN ('RESERVED','SUBMITTED','CONFIRMED','REVERTED')),
      expected_json TEXT NOT NULL,
      tx_hash TEXT,
      tx_nonce INTEGER,
      result_json TEXT,
      created_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS exposure_runs (
      job_id TEXT PRIMARY KEY,
      exposure_id TEXT NOT NULL,
      side TEXT NOT NULL,
      target_units INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    ) STRICT;
  `);
  migrateHedgeRunStates(db);
}

/**
 * Databases created before the human-approval guardrail have a run-state CHECK without PENDING_APPROVAL and
 * APPROVED, so parking an order for approval failed with an internal error. Rebuild the table once, keeping rows.
 */
function migrateHedgeRunStates(db: DatabaseSync): void {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'hedge_runs'").get() as { sql: string } | undefined;
  if (!row || row.sql.includes('PENDING_APPROVAL')) return;
  const cols = (db.prepare('PRAGMA table_info(hedge_runs)').all() as { name: string }[]).map((c) => c.name).join(', ');
  db.exec('BEGIN');
  try {
    db.exec(`${hedgeRunsDdl('hedge_runs_new')} INSERT INTO hedge_runs_new (${cols}) SELECT ${cols} FROM hedge_runs; DROP TABLE hedge_runs; ALTER TABLE hedge_runs_new RENAME TO hedge_runs;`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Which declared exposure a hedge run served, and the remaining target it was capped at. */
export interface ExposureRun {
  exposureId: string;
  side: 'LONG' | 'SHORT';
  targetUnits: number;
}

/** First write wins: re-running a job never changes the exposure it was claimed for. */
export function recordExposureRun(db: DatabaseSync, jobId: string, e: ExposureRun): void {
  db.prepare('INSERT OR IGNORE INTO exposure_runs (job_id, exposure_id, side, target_units, created_at) VALUES (?, ?, ?, ?, ?)').run(
    jobId,
    e.exposureId,
    e.side,
    e.targetUnits,
    Math.floor(Date.now() / 1000)
  );
}

export function readExposureRun(db: DatabaseSync, jobId: string): ExposureRun | null {
  const row = db.prepare('SELECT exposure_id, side, target_units FROM exposure_runs WHERE job_id = ?').get(jobId);
  if (!isRecord(row)) return null;
  return { exposureId: String(row.exposure_id), side: row.side === 'SHORT' ? 'SHORT' : 'LONG', targetUnits: Number(row.target_units) };
}

function toBigintOrNull(value: unknown): bigint | null {
  if (value === null || value === undefined) return null;
  return BigInt(value as number | bigint);
}

function rowToRun(row: unknown): HedgeRun {
  if (!isRecord(row)) throw new TypeError('unexpected hedge run row');
  return {
    paymentTx: String(row.payment_tx),
    jobId: String(row.job_id),
    seriesId: String(row.series_id),
    evidenceHash: String(row.evidence_hash),
    manifestHash: String(row.manifest_hash),
    marketAddress: String(row.market_address),
    taker: String(row.taker),
    maker: String(row.maker),
    state: String(row.state) as HedgeRunState,
    side: row.side === null ? null : String(row.side),
    reason: row.reason === null ? null : String(row.reason),
    units: toBigintOrNull(row.units),
    totalMicros: toBigintOrNull(row.total_micros),
    quoteNonce: row.quote_nonce === null ? null : String(row.quote_nonce),
    decisionAnchorJson: row.decision_anchor_json === null ? null : String(row.decision_anchor_json),
    txHash: row.tx_hash === null ? null : String(row.tx_hash),
    txNonce: row.tx_nonce === null || row.tx_nonce === undefined ? null : Number(row.tx_nonce),
    filledAt: row.filled_at === null || row.filled_at === undefined ? null : Number(row.filled_at),
    networkFeeTinybars: row.network_fee_tinybars === null ? null : String(row.network_fee_tinybars),
    gasFeeWeiDecimal: row.gas_fee_wei_decimal === null ? null : String(row.gas_fee_wei_decimal),
    error: row.error === null ? null : String(row.error),
  };
}

const RUN_COLUMNS = `payment_tx, job_id, series_id, evidence_hash, manifest_hash, market_address, taker, maker,
  state, side, reason, units, total_micros, quote_nonce, decision_anchor_json, tx_hash, tx_nonce, filled_at,
  network_fee_tinybars, gas_fee_wei_decimal, error`;

export function readRun(db: DatabaseSync, jobId: string): HedgeRun | null {
  const row = db.prepare(`SELECT ${RUN_COLUMNS} FROM hedge_runs WHERE job_id = ?`).get(jobId);
  return row ? rowToRun(row) : null;
}

export function listRuns(db: DatabaseSync, seriesId: string): HedgeRun[] {
  return (db.prepare(`SELECT ${RUN_COLUMNS} FROM hedge_runs WHERE series_id = ? ORDER BY created_at`).all(seriesId) as unknown[]).map(rowToRun);
}

function hasActiveAction(db: DatabaseSync): boolean {
  return db.prepare(`SELECT action_key FROM market_actions WHERE state IN (${ACTIVE_ACTION_STATES}) LIMIT 1`).get() !== undefined;
}

/**
 * Claim a fulfilled payment for hedging. Inside one BEGIN IMMEDIATE:
 * - the payments row must exist with matching tx, inference kind, exact job
 *   resource id, FULFILLED state and consensus/usage present
 * - no run for this payment or job anywhere (any series)
 * - no active run anywhere in this single-market database
 * - no ambiguous active market action
 * Returns false when the claim is not won.
 */
export function claimHedgeRun(
  db: DatabaseSync,
  input: {
    paymentTx: string;
    jobId: string;
    seriesId: string;
    evidenceHash: string;
    manifestHash: string;
    marketAddress: string;
    taker: string;
    maker: string;
  }
): boolean {
  return inWriteTransaction(db, () => {
    const payment = db
      .prepare(
        `SELECT tx_id FROM payments
         WHERE tx_id = ? AND kind = 'inference' AND resource_id = ? AND state = 'FULFILLED'
           AND consensus_timestamp IS NOT NULL AND input_tokens IS NOT NULL AND output_tokens IS NOT NULL`
      )
      .get(input.paymentTx, input.jobId);
    if (!payment) return false;
    if (db.prepare('SELECT payment_tx FROM hedge_runs WHERE payment_tx = ?').get(input.paymentTx)) return false;
    if (db.prepare('SELECT job_id FROM hedge_runs WHERE job_id = ?').get(input.jobId)) return false;
    if (db.prepare(`SELECT payment_tx FROM hedge_runs WHERE state IN (${ACTIVE_RUN_STATES}) LIMIT 1`).get()) return false;
    if (hasActiveAction(db)) return false;
    db.prepare(
      `INSERT INTO hedge_runs (payment_tx, job_id, series_id, evidence_hash, manifest_hash, market_address, taker, maker, state, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DECIDING', ?)`
    ).run(
      input.paymentTx,
      input.jobId,
      input.seriesId,
      input.evidenceHash,
      input.manifestHash,
      input.marketAddress,
      input.taker,
      input.maker,
      Math.floor(Date.now() / 1000)
    );
    return true;
  });
}

export function committedSpendMicros(db: DatabaseSync, seriesId: string): bigint {
  const rows = db
    .prepare(`SELECT total_micros FROM hedge_runs WHERE series_id = ? AND state IN ('FILLED','RESERVED','SUBMITTED') AND total_micros IS NOT NULL`)
    .all(seriesId) as Record<string, unknown>[];
  let sum = 0n;
  for (const row of rows) sum += BigInt(row.total_micros as number | bigint);
  return sum;
}

/** Run `action` inside a single write lock so budget computation and the
 * reservation it justifies are atomic. */
export function withBudgetLock<T>(db: DatabaseSync, action: () => T): T {
  return inWriteTransaction(db, action);
}

/**
 * Persist the model decision + HCS anchor. HOLD transitions DECIDING -> HOLD
 * (no fill ever follows). LONG/SHORT update the already-RESERVED row in place
 * — the state machine never goes backwards.
 */
export function recordDecision(
  db: DatabaseSync,
  jobId: string,
  input: { side: 'LONG' | 'SHORT' | 'HOLD'; reason: string; anchorJson: string }
): void {
  if (input.side === 'HOLD') {
    const result = db
      .prepare(`UPDATE hedge_runs SET state = 'HOLD', side = 'HOLD', reason = ?, decision_anchor_json = ? WHERE job_id = ? AND state = 'DECIDING'`)
      .run(input.reason, input.anchorJson, jobId);
    if (Number(result.changes) !== 1) throw new Error(`hold decision record failed for job ${jobId}`);
    return;
  }
  const result = db
    .prepare(`UPDATE hedge_runs SET side = ?, reason = ?, decision_anchor_json = ? WHERE job_id = ? AND state = 'RESERVED'`)
    .run(input.side, input.reason, input.anchorJson, jobId);
  if (Number(result.changes) !== 1) throw new Error(`decision record failed for job ${jobId}`);
}

/**
 * Mark REJECTED with the guard reason. When the model already answered, its
 * side/reason are persisted alongside (never converted into a fake HOLD) via
 * COALESCE so an existing decision is never overwritten.
 */
export function recordRejection(
  db: DatabaseSync,
  jobId: string,
  guard: string,
  decision?: { side: 'LONG' | 'SHORT' | 'HOLD'; reason: string }
): void {
  const sanitized = guard.slice(0, 200);
  const result = db
    .prepare(
      `UPDATE hedge_runs SET state = 'REJECTED', error = ?,
         side = COALESCE(?, side), reason = COALESCE(?, reason)
       WHERE job_id = ? AND state IN ('DECIDING','RESERVED','APPROVED')`
    )
    .run(sanitized, decision?.side ?? null, decision?.reason ?? null, jobId);
  if (Number(result.changes) !== 1) throw new Error(`rejection record failed for job ${jobId}`);
}

/** v2 markets: pin the run to the maker of the chosen quote (placeholder until then),
 * so reconciliation checks the TradeFilled event against exactly that maker. */
export function setRunMaker(db: DatabaseSync, jobId: string, maker: string): boolean {
  const result = db
    .prepare(`UPDATE hedge_runs SET maker = ? WHERE job_id = ? AND state = 'DECIDING'`)
    .run(maker.toLowerCase(), jobId);
  return Number(result.changes) === 1;
}

/** Reserve the final fill size after refreshed inputs: CAS DECIDING -> RESERVED
 * with exact units/total, only inside the same lock that computed the budget. */
export function reserveRun(
  db: DatabaseSync,
  jobId: string,
  input: { units: bigint; totalMicros: bigint; quoteNonce: string }
): boolean {
  const result = db
    .prepare(
      `UPDATE hedge_runs SET state = 'RESERVED', units = ?, total_micros = ?, quote_nonce = ? WHERE job_id = ? AND state = 'DECIDING'`
    )
    .run(input.units, input.totalMicros, input.quoteNonce, jobId);
  return Number(result.changes) === 1;
}

/**
 * Human-approval guardrail. An order above the operator threshold parks in
 * PENDING_APPROVAL with the exact decided side/units/total. It is not an
 * active state and holds no budget; the job is never freed for replay.
 */
export function recordPendingApproval(
  db: DatabaseSync,
  jobId: string,
  input: { side: 'LONG' | 'SHORT'; reason: string; units: bigint; totalMicros: bigint; quoteNonce: string; anchorJson: string }
): void {
  const result = db
    .prepare(
      `UPDATE hedge_runs SET state = 'PENDING_APPROVAL', side = ?, reason = ?, units = ?, total_micros = ?, quote_nonce = ?, decision_anchor_json = ?
       WHERE job_id = ? AND state = 'DECIDING'`
    )
    .run(input.side, input.reason, input.units, input.totalMicros, input.quoteNonce, input.anchorJson, jobId);
  if (Number(result.changes) !== 1) throw new Error(`pending approval record failed for job ${jobId}`);
}

/** PENDING_APPROVAL -> APPROVED. Idempotent for APPROVED; any other state throws. */
export function approveRun(db: DatabaseSync, jobId: string): 'approved' | 'already_approved' {
  const result = db.prepare(`UPDATE hedge_runs SET state = 'APPROVED' WHERE job_id = ? AND state = 'PENDING_APPROVAL'`).run(jobId);
  if (Number(result.changes) === 1) return 'approved';
  if (readRun(db, jobId)?.state === 'APPROVED') return 'already_approved';
  throw new Error(`job ${jobId} is not awaiting approval`);
}

/** PENDING_APPROVAL or APPROVED -> terminal REJECTED. Idempotent for an earlier denial. */
export function denyRun(db: DatabaseSync, jobId: string): 'denied' | 'already_denied' {
  const result = db
    .prepare(`UPDATE hedge_runs SET state = 'REJECTED', error = ? WHERE job_id = ? AND state IN ('PENDING_APPROVAL','APPROVED')`)
    .run(HUMAN_DENIED, jobId);
  if (Number(result.changes) === 1) return 'denied';
  const run = readRun(db, jobId);
  if (run?.state === 'REJECTED' && run.error === HUMAN_DENIED) return 'already_denied';
  throw new Error(`job ${jobId} is not awaiting approval`);
}

/**
 * APPROVED -> RESERVED for the approved fill, under the same admission rules
 * as a fresh claim: no other active run or market action. Stored side/units/
 * total are kept; the caller revalidates them first. Call inside withBudgetLock.
 */
export function reserveApprovedRun(db: DatabaseSync, jobId: string): boolean {
  if (db.prepare(`SELECT payment_tx FROM hedge_runs WHERE state IN (${ACTIVE_RUN_STATES}) LIMIT 1`).get()) return false;
  if (hasActiveAction(db)) return false;
  const result = db.prepare(`UPDATE hedge_runs SET state = 'RESERVED' WHERE job_id = ? AND state = 'APPROVED'`).run(jobId);
  return Number(result.changes) === 1;
}

/** Persist tx hash + sender nonce BEFORE broadcast. */
export function recordSubmission(db: DatabaseSync, jobId: string, txHash: string, txNonce: number): void {
  const result = db
    .prepare(`UPDATE hedge_runs SET state = 'SUBMITTED', tx_hash = ?, tx_nonce = ? WHERE job_id = ? AND state = 'RESERVED'`)
    .run(txHash, txNonce, jobId);
  if (Number(result.changes) !== 1) throw new Error(`submission record failed for job ${jobId}`);
}

/** FILLED only on exact verified receipt + event match. */
export function recordFilled(
  db: DatabaseSync,
  jobId: string,
  input: { filledAt: number; networkFeeTinybars: string | null; gasFeeWeiDecimal: string | null }
): void {
  const result = db
    .prepare(
      `UPDATE hedge_runs SET state = 'FILLED', filled_at = ?, network_fee_tinybars = ?, gas_fee_wei_decimal = ?
       WHERE job_id = ? AND state = 'SUBMITTED'`
    )
    .run(input.filledAt, input.networkFeeTinybars, input.gasFeeWeiDecimal, jobId);
  if (Number(result.changes) !== 1) throw new Error(`fill record failed for job ${jobId}`);
}

/** REVERTED releases the budget reservation but never frees the job for replay. */
export function recordReverted(db: DatabaseSync, jobId: string): void {
  const result = db
    .prepare(`UPDATE hedge_runs SET state = 'REVERTED' WHERE job_id = ? AND state = 'SUBMITTED'`)
    .run(jobId);
  if (Number(result.changes) !== 1) throw new Error(`revert record failed for job ${jobId}`);
}

// ---- market_actions: exactly-once settle/redeem with immutable expectations ----

function rowToAction(row: unknown): MarketAction {
  if (!isRecord(row)) throw new TypeError('unexpected market action row');
  return {
    actionKey: String(row.action_key),
    kind: String(row.kind) as MarketAction['kind'],
    state: String(row.state) as MarketActionState,
    expectedJson: String(row.expected_json),
    txHash: row.tx_hash === null ? null : String(row.tx_hash),
    txNonce: row.tx_nonce === null || row.tx_nonce === undefined ? null : Number(row.tx_nonce),
    resultJson: row.result_json === null ? null : String(row.result_json),
  };
}

export function readAction(db: DatabaseSync, actionKey: string): MarketAction | null {
  const row = db
    .prepare('SELECT action_key, kind, state, expected_json, tx_hash, tx_nonce, result_json FROM market_actions WHERE action_key = ?')
    .get(actionKey);
  return row ? rowToAction(row) : null;
}

/**
 * Reserve the action before any signing, with the immutable expected outcome
 * JSON the reconciliation must match exactly. Blocked when the key exists, or
 * any other action is still active (single-signer backend: competing writes
 * are never admitted).
 */
export function reserveAction(db: DatabaseSync, actionKey: string, kind: 'settle' | 'redeem', expectedJson: string): boolean {
  return inWriteTransaction(db, () => {
    if (db.prepare('SELECT action_key FROM market_actions WHERE action_key = ?').get(actionKey)) return false;
    if (hasActiveAction(db)) return false;
    db.prepare('INSERT INTO market_actions (action_key, kind, state, expected_json, created_at) VALUES (?, ?, ?, ?, ?)').run(
      actionKey,
      kind,
      'RESERVED',
      expectedJson,
      Math.floor(Date.now() / 1000)
    );
    return true;
  });
}

/** CAS RESERVED -> SUBMITTED with hash+nonce, persisted before broadcast. */
export function recordActionSubmission(db: DatabaseSync, actionKey: string, txHash: string, txNonce: number): void {
  const result = db
    .prepare(`UPDATE market_actions SET state = 'SUBMITTED', tx_hash = ?, tx_nonce = ? WHERE action_key = ? AND state = 'RESERVED'`)
    .run(txHash, txNonce, actionKey);
  if (Number(result.changes) !== 1) throw new Error(`action submission record failed for ${actionKey}`);
}

export function recordActionConfirmed(db: DatabaseSync, actionKey: string, resultJson: string): void {
  const result = db
    .prepare(`UPDATE market_actions SET state = 'CONFIRMED', result_json = ? WHERE action_key = ? AND state = 'SUBMITTED'`)
    .run(resultJson, actionKey);
  if (Number(result.changes) !== 1) throw new Error(`action confirmation failed for ${actionKey}`);
}

export function recordActionReverted(db: DatabaseSync, actionKey: string): void {
  const result = db
    .prepare(`UPDATE market_actions SET state = 'REVERTED' WHERE action_key = ? AND state = 'SUBMITTED'`)
    .run(actionKey);
  if (Number(result.changes) !== 1) throw new Error(`action revert record failed for ${actionKey}`);
}

export function listActions(db: DatabaseSync, keys: string[]): MarketAction[] {
  if (keys.length === 0) return [];
  const placeholders = keys.map(() => '?').join(',');
  return (
    db.prepare(`SELECT action_key, kind, state, expected_json, tx_hash, tx_nonce, result_json FROM market_actions WHERE action_key IN (${placeholders})`).all(...keys) as unknown[]
  ).map(rowToAction);
}
