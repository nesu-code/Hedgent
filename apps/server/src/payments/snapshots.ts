/**
 * Buyer pilot: paid snapshot artifact sales plus the seller ledger.
 *
 * Product framing: the paid artifact is a packaged, payment-bound copy of
 * benchmark data that remains independently verifiable for free at
 * /v1/index/evidence/<hash>. A sale is a paid service — it is not, by itself,
 * proof of a profitable agent.
 */
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import {
  readPayment,
  startPayment,
  completeSnapshotSale,
  inWriteTransaction,
  type PaymentRow,
} from '../state/db.js';
import { readManifest, readSnapshot } from '../benchmark/store.js';
import type { SnapshotSalesConfig } from '../config.js';
import { challengeHeaders, exactUsdcTerms, settlementHeaders } from './x402.js';
import { defaultRail, type PaymentRail } from './rail.js';
import { txLink } from '../chain/explorer.js';

const HASH_RE = /^0x[0-9a-f]{64}$/;
const RETRY_AFTER_SECONDS = '5';

const RATE_LIMIT_PER_MINUTE = 30;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_TRACKED = 10_000;

/** In-memory fixed-window limiter keyed by verified payer account. */
function makePayerLimiter(limit: number, now: () => number = Date.now) {
  const windows = new Map<string, { start: number; count: number }>();
  return (payer: string): boolean => {
    const t = now();
    if (windows.size >= RATE_MAX_TRACKED) {
      for (const [k, w] of windows) if (t - w.start >= RATE_WINDOW_MS) windows.delete(k);
      if (windows.size >= RATE_MAX_TRACKED) return false;
    }
    const w = windows.get(payer);
    if (!w || t - w.start >= RATE_WINDOW_MS) {
      windows.set(payer, { start: t, count: 1 });
      return true;
    }
    w.count++;
    return w.count <= limit;
  };
}

function matchesStored(row: PaymentRow, transactionId: string, buyer: string, config: SnapshotSalesConfig): boolean {
  return (
    row.txId === transactionId &&
    row.payer === buyer &&
    row.payee === config.payeeAccountId &&
    row.amountMicros === config.priceMicros
  );
}

function purchaseReceipt(row: PaymentRow) {
  return {
    transactionId: row.txId,
    amountMicros: row.amountMicros.toString(),
    fulfilledAt: row.fulfilledAt,
  };
}

export function registerSnapshotRoutes(
  app: Hono,
  db: DatabaseSync | null,
  config: SnapshotSalesConfig | null,
  rail: PaymentRail = defaultRail
): void {
  const allowPurchase = makePayerLimiter(RATE_LIMIT_PER_MINUTE);

  app.get('/v1/index/snapshots/:round', async (c) => {
    c.header('cache-control', 'no-store');

    const round = c.req.param('round');
    if (!HASH_RE.test(round)) return c.json({ error: 'invalid_round' }, 400);
    if (!db) return c.json({ error: 'snapshots_disabled' }, 503);

    const snapshot = readSnapshot(db, round as `0x${string}`);
    if (!snapshot || !snapshot.anchor) return c.json({ error: 'snapshot_not_found' }, 404);
    if (!config) return c.json({ error: 'snapshots_disabled' }, 503);
    const manifest = readManifest(db, snapshot.seriesId);
    if (!manifest) return c.json({ error: 'snapshot_not_found' }, 404);

    const resourceUrl = `${config.publicOrigin}/v1/index/snapshots/${round}`;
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

    // Closed mode: the single allowlisted buyer, resource known up front.
    // Open mode: the buyer is the facilitator-verified payer (never a header or
    // URL value), so the resource is (round, payer) and is verified on every
    // request, including replays: a forged payload carrying someone else's
    // public transaction id fails verification and cannot read their receipt.
    let buyer: string;
    let resourceId: string;
    let inserted = false;
    if (config.open) {
      try {
        buyer = await rail.verifySignedPayment(parsed.payload, terms);
      } catch {
        return c.json({ error: 'payment_verification_failed' }, 402);
      }
      if (!allowPurchase(buyer)) {
        c.header('retry-after', '60');
        return c.json({ error: 'rate_limited' }, 429);
      }
      resourceId = `${round}:${buyer}`;
    } else {
      buyer = config.buyerAccountId;
      resourceId = `${round}:${buyer}`;
    }
    let row = readPayment(db, 'snapshot', resourceId);
    if (!row) {
      if (!config.open) {
        let payer: string;
        try {
          payer = await rail.verifySignedPayment(parsed.payload, terms);
        } catch {
          return c.json({ error: 'payment_verification_failed' }, 402);
        }
        // Exact allowlist assertion against the facilitator-discovered payer.
        if (payer !== config.buyerAccountId) return c.json({ error: 'buyer_not_allowed' }, 403);
      }
      const reservation = inWriteTransaction(db, () => {
        const existing = readPayment(db, 'snapshot', resourceId);
        if (existing) return { won: false, row: existing };
        const won = startPayment(db, {
          txId: parsed.transactionId,
          kind: 'snapshot',
          resourceId,
          payer: buyer,
          payee: config.payeeAccountId,
          amountMicros: config.priceMicros,
        });
        return { won, row: readPayment(db, 'snapshot', resourceId) };
      });
      row = reservation.row;
      inserted = reservation.won;
    }

    if (!row) return c.json({ error: 'reservation_conflict' }, 409);
    if (!matchesStored(row, parsed.transactionId, buyer, config)) {
      return c.json({ error: 'payment_conflict' }, 409);
    }

    if (row.state === 'FULFILLED') {
      // Repeat of an already-fulfilled sale: same artifact, same receipt, no network.
      const headers = settlementHeaders(row.txId, row.payer);
      headers.forEach((value, key) => c.header(key, value));
      return c.json(artifactBody(round, snapshot.canonicalSnapshot, manifest, snapshot, row), 200);
    }
    if (row.state === 'RUNNING' || row.state === 'CONFIRMED') {
      // Snapshot sales never enter these states; treat as operator-inspection.
      return c.json({ error: 'reconciliation_pending' }, 409);
    }

    if (inserted) {
      try {
        await rail.submitSignedPayment(parsed.payload, terms, parsed.transactionId, row.payer);
      } catch {
        // ambiguous — mirror is the source of truth from here; never retry settle
      }
    }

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

    // Durable fulfillment exactly once; then re-read — the receipt returned
    // always reflects the durable row, never an in-memory assumption.
    completeSnapshotSale(db, row.txId, confirmed.consensusTimestamp, Math.floor(Date.now() / 1000));
    const final = readPayment(db, 'snapshot', resourceId);
    if (!final || final.state !== 'FULFILLED') {
      return c.json({ error: 'reconciliation_pending' }, 409);
    }
    const headers = settlementHeaders(final.txId, final.payer);
    headers.forEach((value, key) => c.header(key, value));
    return c.json(artifactBody(round, snapshot.canonicalSnapshot, manifest, snapshot, final), 200);
  });

  app.get('/v1/books', (c) => {
    c.header('cache-control', 'no-store');
    if (!db || !config) return c.json({ error: 'books_unavailable' }, 404);
    const seller = config.payeeAccountId;

    // Revenue: FULFILLED snapshot sales paid TO the seller.
    const revenueRows = db
      .prepare(
        `SELECT tx_id, payer, amount_micros, consensus_timestamp, fulfilled_at FROM payments
         WHERE kind = 'snapshot' AND state = 'FULFILLED' AND payee = ?`
      )
      .all(seller) as Record<string, unknown>[];

    // Costs: confirmed-or-later inference payments debited BY the same seller
    // account (the service is its own hedger). A consensus timestamp is required
    // so every counted row is chain-confirmed.
    const costRows = db
      .prepare(
        `SELECT tx_id, payee, amount_micros, consensus_timestamp, input_tokens, output_tokens FROM payments
         WHERE kind = 'inference' AND state IN ('CONFIRMED','RUNNING','FULFILLED') AND payer = ?
           AND consensus_timestamp IS NOT NULL`
      )
      .all(seller) as Record<string, unknown>[];

    let revenueMicros = 0n;
    const revenue = revenueRows.map((row) => {
      const amount = BigInt(row.amount_micros as number | bigint);
      revenueMicros += amount;
      return {
        transactionId: String(row.tx_id),
        hashscanUrl: txLink(String(row.tx_id)),
        payerAccountId: String(row.payer),
        payeeAccountId: seller,
        amountMicros: amount.toString(),
        consensusTimestamp: String(row.consensus_timestamp),
      };
    });

    let expenseMicros = 0n;
    const expenses = costRows.map((row) => {
      const amount = BigInt(row.amount_micros as number | bigint);
      expenseMicros += amount;
      return {
        transactionId: String(row.tx_id),
        hashscanUrl: txLink(String(row.tx_id)),
        payerAccountId: seller,
        payeeAccountId: String(row.payee),
        amountMicros: amount.toString(),
        inputTokens: row.input_tokens === null ? null : Number(row.input_tokens),
        outputTokens: row.output_tokens === null ? null : Number(row.output_tokens),
        consensusTimestamp: String(row.consensus_timestamp),
      };
    });

    // Index data sales: FULFILLED snapshot sales from payers other than the
    // seller account itself. Only public on-chain facts: payer account, amount,
    // tx id, consensus time. Whether a payer is independent of the builder is
    // not asserted here.
    const sales = revenue.filter((r) => r.payerAccountId !== seller);
    const indexDataSales = {
      distinctBuyers: new Set(sales.map((r) => r.payerAccountId)).size,
      saleCount: sales.length,
      totalMicros: sales.reduce((sum, r) => sum + BigInt(r.amountMicros), 0n).toString(),
      sales,
    };

    return c.json({
      period: 'all-recorded',
      scope: 'confirmed-testnet-usdc-only',
      qualification: 'not-assessed',
      sellerAccountId: seller,
      revenueMicros: revenueMicros.toString(),
      expenseMicros: expenseMicros.toString(),
      revenue,
      indexDataSales,
      expenses,
    });
  });
}

function artifactBody(
  round: string,
  canonicalSnapshot: string,
  manifest: unknown,
  snapshot: { evidenceHash: string; manifestHash: string; anchor: { topicId: string; sequence: string; transactionId: string } | null },
  row: PaymentRow
) {
  return {
    round,
    packet: {
      snapshot: JSON.parse(canonicalSnapshot) as unknown,
      canonicalSnapshot,
      manifest,
      evidenceHash: snapshot.evidenceHash,
      manifestHash: snapshot.manifestHash,
      anchor: snapshot.anchor,
    },
    purchase: purchaseReceipt(row),
  };
}
