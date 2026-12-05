/**
 * POST /v1/advise: the paid Hedgent Hedge Advisor.
 *
 * Open-mode x402 (same discipline as open snapshot sales): the payer is the
 * account the facilitator discovers from the signed transaction, never a
 * request value; every request, replays included, is verified first; one
 * purchase per (request hash, payer); the delivered body is stored and a
 * replay returns it without recomputing, calling the model, or settling again.
 * The plan is deterministic (see ../advisor/plan.ts); the model only phrases
 * the rationales and its failure falls back to a template. The request body is
 * validated before any 402 is issued. Revenue counts only when a buyer other
 * than the builder pays.
 */
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { readPayment, startPayment, completeAdviceSale, readAdviceBody, inWriteTransaction, type PaymentRow } from '../state/db.js';
import type { AdvisorConfig } from '../config.js';
import { challengeHeaders, exactUsdcTerms, settlementHeaders } from './x402.js';
import { defaultRail, type PaymentRail } from './rail.js';
import { makePayerLimiter } from '../lib/payer-limiter.js';
import { buildPlan, parseAdviceRequest, requestHash, NOT_ADVICE, VALID_FOR_SECONDS } from '../advisor/plan.js';
import { writeRationales, type RationaleResult, type RationaleWriter } from '../advisor/rationale.js';

const RATE_LIMIT_PER_MINUTE = 10;
const RETRY_AFTER_SECONDS = '5';
const MAX_BODY_BYTES = 8 * 1024;

function matchesStored(row: PaymentRow, transactionId: string, buyer: string, config: AdvisorConfig): boolean {
  return row.txId === transactionId && row.payer === buyer && row.payee === config.payeeAccountId && row.amountMicros === config.priceMicros;
}

export function registerAdvisorRoutes(
  app: Hono,
  db: DatabaseSync | null,
  config: AdvisorConfig | null,
  spreadBps: bigint,
  rail: PaymentRail = defaultRail,
  writer: RationaleWriter = writeRationales,
  clock: () => number = () => Math.floor(Date.now() / 1000)
): void {
  const allowPurchase = makePayerLimiter(RATE_LIMIT_PER_MINUTE);

  app.post('/v1/advise', async (c) => {
    c.header('cache-control', 'no-store');
    if (!config || !db) return c.json({ error: 'advisor_disabled' }, 503);

    const declared = Number(c.req.header('content-length') ?? '0');
    if (declared > MAX_BODY_BYTES) return c.json({ error: 'body_too_large' }, 413);
    const raw = await c.req.text().catch(() => null);
    if (raw === null) return c.json({ error: 'invalid_request', detail: 'unreadable body' }, 400);
    if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return c.json({ error: 'body_too_large' }, 413);
    let exposures;
    try {
      exposures = parseAdviceRequest(JSON.parse(raw));
    } catch (err) {
      return c.json({ error: 'invalid_request', detail: err instanceof SyntaxError ? 'invalid JSON' : err instanceof Error ? err.message.slice(0, 200) : 'invalid' }, 400);
    }
    const hash = requestHash(exposures);

    const resourceUrl = `${config.publicOrigin}/v1/advise`;
    const terms = exactUsdcTerms(config.payeeAccountId, config.priceMicros);
    const header = c.req.header('payment-signature');
    if (!header) {
      challengeHeaders(resourceUrl, terms).forEach((value, key) => c.header(key, value));
      return c.json({ error: 'payment_required' }, 402);
    }

    let parsed: { payload: Parameters<PaymentRail['verifySignedPayment']>[0]; transactionId: string };
    try {
      parsed = rail.readSignedPayment(header, resourceUrl, terms);
    } catch {
      return c.json({ error: 'invalid_payment' }, 400);
    }

    // The buyer is only ever the facilitator-verified payer, on every request.
    let buyer: string;
    try {
      buyer = await rail.verifySignedPayment(parsed.payload, terms);
    } catch {
      return c.json({ error: 'payment_verification_failed' }, 402);
    }
    if (!allowPurchase(buyer)) {
      c.header('retry-after', '60');
      return c.json({ error: 'rate_limited' }, 429);
    }

    const resourceId = `${hash}:${buyer}`;
    let row = readPayment(db, 'advice', resourceId);
    let inserted = false;
    if (!row) {
      const reservation = inWriteTransaction(db, () => {
        const existing = readPayment(db, 'advice', resourceId);
        if (existing) return { won: false, row: existing };
        const won = startPayment(db, {
          txId: parsed.transactionId,
          kind: 'advice',
          resourceId,
          payer: buyer,
          payee: config.payeeAccountId,
          amountMicros: config.priceMicros,
        });
        return { won, row: readPayment(db, 'advice', resourceId) };
      });
      row = reservation.row;
      inserted = reservation.won;
    }
    // A tx id already bound to another purchase leaves no row for this resource.
    if (!row) return c.json({ error: 'reservation_conflict' }, 409);
    if (!matchesStored(row, parsed.transactionId, buyer, config)) return c.json({ error: 'payment_conflict' }, 409);

    const deliver = (body: string, tx: PaymentRow) => {
      settlementHeaders(tx.txId, tx.payer).forEach((value, key) => c.header(key, value));
      return c.body(body, 200, { 'content-type': 'application/json' });
    };
    const stored = (tx: PaymentRow) => {
      const body = readAdviceBody(db, tx.txId);
      return tx.state === 'FULFILLED' && body ? deliver(body, tx) : c.json({ error: 'reconciliation_pending' }, 409);
    };

    if (row.state === 'FULFILLED') return stored(row);
    if (row.state !== 'SETTLING') return c.json({ error: 'reconciliation_pending' }, 409);

    if (inserted) {
      try {
        await rail.submitSignedPayment(parsed.payload, terms, parsed.transactionId, row.payer);
      } catch {
        // ambiguous: the mirror node is the source of truth; never retry settle
      }
    }
    let confirmed;
    try {
      confirmed = await rail.confirmHederaPayment(row.txId, { payerAccountId: row.payer, payeeAccountId: row.payee, amountMicros: row.amountMicros });
    } catch {
      confirmed = null;
    }
    if (!confirmed) {
      c.header('retry-after', RETRY_AFTER_SECONDS);
      return c.json({ error: 'settlement_unconfirmed' }, 202);
    }

    // Paid and confirmed: from here the call must succeed whatever the model does.
    const advice = buildPlan(db, exposures, spreadBps, clock());
    let usage: RationaleResult['usage'] = null;
    if (config.model && config.llm) {
      try {
        const result = await writer(exposures, advice, config.model, config.llm);
        result.texts.forEach((text, i) => {
          advice[i].rationale = text;
        });
        usage = result.usage;
      } catch {
        // template rationales already in place
      }
    }
    const body = JSON.stringify({ advice, validForSeconds: VALID_FOR_SECONDS, issuedAt: clock(), notAdvice: NOT_ADVICE });
    completeAdviceSale(db, row.txId, confirmed.consensusTimestamp, clock(), body, usage);
    // Re-read: a concurrent duplicate may have won; the durable row is the answer.
    const final = readPayment(db, 'advice', resourceId);
    return final ? stored(final) : c.json({ error: 'reconciliation_pending' }, 409);
  });
}
