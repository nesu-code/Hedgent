/**
 * GET /v1/books: the seller ledger. Only public on-chain facts plus recorded
 * model usage. Independence of a buyer from the builder is never asserted: the
 * ledger can only exclude the seller account itself.
 */
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import type { AdvisorConfig, SnapshotSalesConfig } from '../config.js';
import { txLink } from '../chain/explorer.js';

type Row = Record<string, unknown>;

function sumMicros(rows: { amountMicros: string }[]): bigint {
  return rows.reduce((sum, r) => sum + BigInt(r.amountMicros), 0n);
}

export function registerBooksRoutes(
  app: Hono,
  db: DatabaseSync | null,
  snapshotConfig: SnapshotSalesConfig | null,
  advisorConfig: AdvisorConfig | null
): void {
  app.get('/v1/books', (c) => {
    c.header('cache-control', 'no-store');
    if (!db || (!snapshotConfig && !advisorConfig)) return c.json({ error: 'books_unavailable' }, 404);
    const seller = (snapshotConfig?.payeeAccountId ?? advisorConfig?.payeeAccountId) as string;

    // Revenue: FULFILLED snapshot sales paid TO the seller.
    const revenueRows = snapshotConfig
      ? (db
          .prepare(
            `SELECT tx_id, payer, amount_micros, consensus_timestamp, fulfilled_at FROM payments
             WHERE kind = 'snapshot' AND state = 'FULFILLED' AND payee = ?`
          )
          .all(seller) as Row[])
      : [];

    // Costs: confirmed-or-later inference payments debited BY the same seller
    // account (the service is its own hedger). A consensus timestamp is required
    // so every counted row is chain-confirmed.
    const costRows = db
      .prepare(
        `SELECT tx_id, payee, amount_micros, consensus_timestamp, input_tokens, output_tokens FROM payments
         WHERE kind = 'inference' AND state IN ('CONFIRMED','RUNNING','FULFILLED') AND payer = ?
           AND consensus_timestamp IS NOT NULL`
      )
      .all(seller) as Row[];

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

    // Index data sales: FULFILLED snapshot sales from payers other than the seller.
    const sales = revenue.filter((r) => r.payerAccountId !== seller);
    const indexDataSales = {
      distinctBuyers: new Set(sales.map((r) => r.payerAccountId)).size,
      saleCount: sales.length,
      totalMicros: sumMicros(sales).toString(),
      sales,
    };

    // Advice sales: FULFILLED hedge-plan sales paid TO the advisor payee by
    // anyone but that account. Tokens are what the provider reported for the one
    // model call of that sale (null: template served, or usage not reported).
    let adviceSales = null;
    if (advisorConfig) {
      const rows = db
        .prepare(
          `SELECT tx_id, payer, amount_micros, consensus_timestamp, input_tokens, output_tokens FROM payments
           WHERE kind = 'advice' AND state = 'FULFILLED' AND payee = ? AND payer != ?
             AND consensus_timestamp IS NOT NULL ORDER BY fulfilled_at, tx_id`
        )
        .all(advisorConfig.payeeAccountId, advisorConfig.payeeAccountId) as Row[];
      const list = rows.map((row) => ({
        transactionId: String(row.tx_id),
        hashscanUrl: txLink(String(row.tx_id)),
        payerAccountId: String(row.payer),
        payeeAccountId: advisorConfig.payeeAccountId,
        amountMicros: BigInt(row.amount_micros as number | bigint).toString(),
        consensusTimestamp: String(row.consensus_timestamp),
        inputTokens: row.input_tokens === null ? null : Number(row.input_tokens),
        outputTokens: row.output_tokens === null ? null : Number(row.output_tokens),
      }));
      const metered = list.filter((s) => s.inputTokens !== null && s.outputTokens !== null);
      adviceSales = {
        distinctBuyers: new Set(list.map((r) => r.payerAccountId)).size,
        saleCount: list.length,
        totalMicros: sumMicros(list).toString(),
        // Honest cost side: token counts are recorded, a price per token is not
        // known to this server, so no model cost in USDC is stated.
        modelUsage: {
          costMicros: null,
          note: 'model cost not metered by the provider',
          salesWithModelUsage: metered.length,
          salesWithoutModelUsage: list.length - metered.length,
          inputTokens: metered.reduce((s, r) => s + (r.inputTokens as number), 0),
          outputTokens: metered.reduce((s, r) => s + (r.outputTokens as number), 0),
        },
        sales: list,
      };
    }

    // Only measured figures: independent sales revenue minus confirmed USDC the
    // seller paid for inference. Unmetered model usage and builder funding are
    // not estimated and are excluded.
    const independentMicros = sumMicros(sales) + (adviceSales ? BigInt(adviceSales.totalMicros) : 0n);
    const netMeasured = {
      independentRevenueMicros: independentMicros.toString(),
      measuredInferenceCostMicros: expenseMicros.toString(),
      netMicros: (independentMicros - expenseMicros).toString(),
      excludes: 'model usage not metered by the provider, HBAR fees, builder funding',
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
      ...(adviceSales ? { adviceSales } : {}),
      netMeasured,
      expenses,
    });
  });
}
