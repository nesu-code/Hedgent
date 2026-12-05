/**
 * POST /v1/inference/:jobId — one priced inference job per payment.
 *
 * Economic notes: the x402 per-job price is what the buyer pays this service;
 * it is not the upstream provider's separate fee. Spend is booked only when the
 * payment is confirmed on chain. If the payment is confirmed but the provider
 * run is stuck (RUNNING), an operator must reconcile manually — the job must
 * never be used for hedge sizing, never rerun, and never double-billed.
 * Replay of an already-known payment never depends on the facilitator: local
 * state is read before any verification call, and the resource URL inside the
 * payload is wire metadata, not a signature binding.
 */
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { InferenceConfig } from '../config.js';
import {
  readPayment,
  startPayment,
  markConfirmed,
  markRunning,
  completeInference,
  inWriteTransaction,
  type PaymentRow,
} from '../state/db.js';
import {
  challengeHeaders,
  exactUsdcTerms,
  settlementHeaders,
} from './x402.js';
import { runFixedInference } from '../inference/openai.js';
import { defaultRail, type PaymentRail } from './rail.js';

// Lowercase-only canonical UUIDs: uppercase input is rejected, not normalized.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RETRY_AFTER_SECONDS = '5';

function tokenEquals(presented: string, expected: string): boolean {
  // SHA-256 pre-hashing keeps the comparison constant-time without length leakage.
  const a = createHash('sha256').update(presented).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

function receipt(jobId: string, row: PaymentRow) {
  return {
    jobId,
    transactionId: row.txId,
    payerAccountId: row.payer,
    payeeAccountId: row.payee,
    amountMicros: row.amountMicros.toString(),
    consensusTimestamp: row.consensusTimestamp,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    fulfilledAt: row.fulfilledAt,
  };
}

function matchesStored(row: PaymentRow, transactionId: string, payer: string, config: InferenceConfig): boolean {
  return (
    row.txId === transactionId &&
    row.payer === payer &&
    row.payee === config.payeeAccountId &&
    row.amountMicros === config.priceMicros
  );
}

export function registerInferenceRoutes(
  app: Hono,
  db: DatabaseSync | null,
  config: InferenceConfig | null,
  rail: PaymentRail = defaultRail,
  provider: typeof runFixedInference = runFixedInference
): void {
  app.post('/v1/inference/:jobId', async (c) => {
    c.header('cache-control', 'no-store');

    if (!config || !db) {
      return c.json({ error: 'inference_disabled' }, 503);
    }
    const auth = c.req.header('authorization') ?? '';
    const presented = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : '';
    if (presented.length === 0 || !tokenEquals(presented, config.routeToken)) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    const jobId = c.req.param('jobId');
    if (!UUID_RE.test(jobId)) {
      return c.json({ error: 'invalid_job_id' }, 400);
    }

    const resourceUrl = `${config.publicOrigin}/v1/inference/${jobId}`;
    const terms = exactUsdcTerms(config.payeeAccountId, config.priceMicros);

    const header = c.req.header('payment-signature');
    if (!header) {
      const headers = challengeHeaders(resourceUrl, terms);
      headers.forEach((value, key) => c.header(key, value));
      return c.json({ error: 'payment_required' }, 402);
    }

    let parsed: { payload: Parameters<PaymentRail['verifySignedPayment']>[0]; transactionId: string };
    try {
      parsed = rail.readSignedPayment(header, resourceUrl, terms);
    } catch {
      return c.json({ error: 'invalid_payment' }, 400);
    }

    // Local state first: a replay of an already-known payment must never be
    // blocked by (or dependent on) the facilitator.
    let row = readPayment(db, 'inference', jobId);
    let inserted = false;

    if (!row) {
      // New payment only: verify with the facilitator, then reserve under a
      // write transaction with a re-read so a concurrent winner is honored.
      let payer: string;
      try {
        payer = await rail.verifySignedPayment(parsed.payload, terms);
      } catch {
        return c.json({ error: 'payment_verification_failed' }, 402);
      }
      if (payer !== config.payerAccountId) {
        return c.json({ error: 'unauthorized_payer' }, 403);
      }
      const reservation = inWriteTransaction(db, () => {
        const existing = readPayment(db, 'inference', jobId);
        if (existing) return { won: false, row: existing };
        const won = startPayment(db, {
          txId: parsed.transactionId,
          kind: 'inference',
          resourceId: jobId,
          payer,
          payee: config.payeeAccountId,
          amountMicros: config.priceMicros,
        });
        return { won, row: readPayment(db, 'inference', jobId) };
      });
      row = reservation.row;
      inserted = reservation.won;
    }

    if (!row) return c.json({ error: 'reservation_conflict' }, 409);
    if (!matchesStored(row, parsed.transactionId, config.payerAccountId, config)) {
      return c.json({ error: 'payment_conflict' }, 409);
    }
    if (row.state === 'FULFILLED') {
      const headers = settlementHeaders(row.txId, row.payer);
      headers.forEach((value, key) => c.header(key, value));
      return c.json(receipt(jobId, row), 200);
    }
    if (row.state === 'RUNNING') {
      return c.json({ error: 'reconciliation_pending' }, 409);
    }

    if (inserted) {
      // Winner of the reservation: exactly one settlement submission. Any error
      // or timeout is ambiguous — never retry; resolve via the Mirror Node.
      try {
        await rail.submitSignedPayment(parsed.payload, terms, parsed.transactionId, row.payer);
      } catch {
        // ambiguous outcome; the Mirror Node is the source of truth from here
      }
    }
    // SETTLING/CONFIRMED rows (fresh or duplicate request): confirm against the
    // trusted stored expectation, never the caller-supplied terms alone.

    let confirmed;
    try {
      confirmed = await rail.confirmHederaPayment(row.txId, {
        payerAccountId: row.payer,
        payeeAccountId: row.payee,
        amountMicros: row.amountMicros,
      });
    } catch {
      confirmed = null;
    }
    if (!confirmed) {
      c.header('retry-after', RETRY_AFTER_SECONDS);
      return c.json({ error: 'settlement_unconfirmed' }, 202);
    }

    if (row.state === 'SETTLING') {
      markConfirmed(db, row.txId, confirmed.consensusTimestamp);
    }
    const wonRun = markRunning(db, row.txId);
    if (!wonRun) {
      const current = readPayment(db, 'inference', jobId);
      if (current?.state === 'FULFILLED') {
        const headers = settlementHeaders(current.txId, current.payer);
        headers.forEach((value, key) => c.header(key, value));
        return c.json(receipt(jobId, current), 200);
      }
      return c.json({ error: 'reconciliation_pending' }, 409);
    }

    // Only the CAS winner reaches the provider, exactly once.
    let usage;
    try {
      usage = await provider(config.model, config.openaiApiKey);
    } catch {
      // Keep RUNNING: no second bill, no second provider call, no fake usage.
      return c.json({ error: 'provider_incomplete' }, 503);
    }
    const fulfilledAt = Math.floor(Date.now() / 1000);
    completeInference(db, row.txId, usage.inputTokens, usage.outputTokens, fulfilledAt);

    const final = readPayment(db, 'inference', jobId);
    if (final?.state !== 'FULFILLED') {
      return c.json({ error: 'reconciliation_pending' }, 409);
    }
    const headers = settlementHeaders(final.txId, final.payer);
    headers.forEach((value, key) => c.header(key, value));
    return c.json(receipt(jobId, final), 200);
  });
}
