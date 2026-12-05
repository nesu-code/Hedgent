/**
 * Read-only public proof endpoint: sanitized evidence chain for one series.
 * Everything served here comes from local SQLite rows that were verified at
 * write time — no keys, raw prompts, headers or raw transactions. Monetary
 * values are decimal strings. A replay-mode series never presents bill
 * comparison as real cost movement.
 */
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { latestAnchoredSnapshot } from '../benchmark/store.js';
import { listRuns, listActions, HUMAN_DENIED } from './store.js';
import { SLUG_RE, isRecord } from '../lib/guards.js';
import { topicLink, txLink } from '../chain/explorer.js';

export function registerProofRoutes(app: Hono, db: DatabaseSync): void {
  app.get('/v1/proof/:seriesId', (c) => {
    const seriesId = c.req.param('seriesId');
    if (!SLUG_RE.test(seriesId)) return c.json({ error: 'invalid_series_id' }, 400);

    const snapshot = latestAnchoredSnapshot(db, seriesId);
    if (!snapshot) return c.json({ error: 'proof_not_found' }, 404);

    const keys = [`settle:${seriesId}`, ...listRuns(db, seriesId).map((r) => `redeem:${r.jobId}`)];
    const actions = listActions(db, keys);
    const settleAction = actions.find((a) => a.kind === 'settle') ?? null;
    const redeemActions = new Map(actions.filter((a) => a.kind === 'redeem').map((a) => [a.actionKey, a]));

    const runs = listRuns(db, seriesId).map((run) => {
      const payment = db
        .prepare('SELECT payer, payee, amount_micros, consensus_timestamp, input_tokens, output_tokens FROM payments WHERE tx_id = ?')
        .get(run.paymentTx) as Record<string, unknown> | undefined;

      // The agent's own x402 data purchase for the exact snapshot it decided on:
      // the FULFILLED snapshot sale whose buyer is the account that paid inference.
      const sale = payment
        ? (db
            .prepare(
              `SELECT tx_id, amount_micros, consensus_timestamp FROM payments
               WHERE kind = 'snapshot' AND state = 'FULFILLED' AND resource_id = ? AND consensus_timestamp IS NOT NULL`
            )
            .get(`${run.evidenceHash}:${String(payment.payer)}`) as Record<string, unknown> | undefined)
        : undefined;

      let decisionAnchor: { topicId: string; sequence: string } | null = null;
      if (run.decisionAnchorJson) {
        try {
          const parsed: unknown = JSON.parse(run.decisionAnchorJson);
          if (isRecord(parsed) && typeof parsed.topicId === 'string' && typeof parsed.sequence === 'string') {
            decisionAnchor = { topicId: parsed.topicId, sequence: parsed.sequence };
          }
        } catch {
          decisionAnchor = null;
        }
      }

      const redeemKey = `redeem:${run.jobId}`;
      const redeem = redeemActions.get(redeemKey) ?? null;
      let redemption: Record<string, unknown> | null = null;
      if (redeem && redeem.state === 'CONFIRMED' && redeem.resultJson) {
        try {
          const parsed: unknown = JSON.parse(redeem.resultJson);
          if (isRecord(parsed)) {
            redemption = {
              transactionHash: redeem.txHash,
              hashscanUrl: txLink(redeem.txHash),
              side: typeof parsed.side === 'number' ? parsed.side : null,
              units: typeof parsed.units === 'string' ? parsed.units : null,
              payoutMicros: typeof parsed.payoutMicros === 'string' ? parsed.payoutMicros : null,
            };
          }
        } catch {
          redemption = null;
        }
      }

      // Net bill position is shown only after a verified redemption, for both
      // modes — but always explicitly labeled by the index mode that priced the
      // hedge. A replay label never implies realized unhedged cost movement.
      let billComparisonMicros: string | null = null;
      let billComparisonMode: 'actual-transactions-with-replay-index' | 'actual-transactions-with-live-index' | null = null;
      if (redemption && typeof redemption.payoutMicros === 'string' && payment && run.totalMicros !== null) {
        const paid = BigInt(payment.amount_micros as number | bigint);
        const entry = run.totalMicros;
        const payout = BigInt(redemption.payoutMicros);
        billComparisonMicros = (paid + entry - payout).toString();
        billComparisonMode = snapshot.mode === 'live' ? 'actual-transactions-with-live-index' : 'actual-transactions-with-replay-index';
      }

      return {
        jobId: run.jobId,
        state: run.state,
        evidenceHash: run.evidenceHash,
        manifestHash: run.manifestHash,
        guardReason: run.error,
        // PENDING_APPROVAL / APPROVED show the exact order awaiting a human; denial is REJECTED + guardReason.
        approval:
          run.state === 'PENDING_APPROVAL' || run.state === 'APPROVED'
            ? {
                status: run.state === 'APPROVED' ? 'approved' : 'pending',
                units: run.units === null ? null : run.units.toString(),
                totalMicros: run.totalMicros === null ? null : run.totalMicros.toString(),
              }
            : run.state === 'REJECTED' && run.error === HUMAN_DENIED
              ? { status: 'denied', units: null, totalMicros: null }
              : null,
        payment: payment
          ? {
              transactionId: run.paymentTx,
              hashscanUrl: txLink(run.paymentTx),
              debitedMicros: String(payment.amount_micros),
              inputTokens: payment.input_tokens === null ? null : Number(payment.input_tokens),
              outputTokens: payment.output_tokens === null ? null : Number(payment.output_tokens),
              consensusTimestamp: payment.consensus_timestamp === null ? null : String(payment.consensus_timestamp),
            }
          : null,
        dataPurchase: sale
          ? {
              transactionId: String(sale.tx_id),
              hashscanUrl: txLink(String(sale.tx_id)),
              debitedMicros: String(sale.amount_micros),
              consensusTimestamp: String(sale.consensus_timestamp),
              evidenceHash: run.evidenceHash,
            }
          : null,
        decision:
          run.side !== null
            ? {
                side: run.side,
                reason: run.reason,
                hcsTopicId: decisionAnchor?.topicId ?? null,
                hcsSequence: decisionAnchor?.sequence ?? null,
                hcsTopicUrl: topicLink(decisionAnchor?.topicId ?? null),
              }
            : null,
        fill:
          run.state === 'FILLED' && run.txHash !== null
            ? {
                transactionHash: run.txHash,
                hashscanUrl: txLink(run.txHash),
                units: run.units === null ? null : run.units.toString(),
                totalMicros: run.totalMicros === null ? null : run.totalMicros.toString(),
                filledAt: run.filledAt,
                gasFeeWeiDecimal: run.gasFeeWeiDecimal,
                networkFeeTinybars: run.networkFeeTinybars,
              }
            : null,
        submission:
          (run.state === 'SUBMITTED' || run.state === 'REVERTED') && run.txHash !== null
            ? { state: run.state, transactionHash: run.txHash, hashscanUrl: txLink(run.txHash) }
            : null,
        redemption,
        billComparisonMicros,
        billComparisonMode,
      };
    });

    return c.json({
      seriesId,
      mode: snapshot.mode,
      // Replay mode marks historical/backtest data; it never evidences real cost movement.
      index: {
        evidenceHash: snapshot.evidenceHash,
        manifestHash: snapshot.manifestHash,
        indexE6: snapshot.indexE6,
        observedAt: snapshot.observedAt,
        sourceObservedAt: snapshot.sourceObservedAt,
        anchor: snapshot.anchor,
        hcsTopicUrl: topicLink(snapshot.anchor.topicId),
      },
      hedgeRuns: runs,
      settlement: settleAction
        ? {
            state: settleAction.state,
            transactionHash: settleAction.txHash,
            hashscanUrl: txLink(settleAction.txHash),
            result: settleAction.resultJson ? (JSON.parse(settleAction.resultJson) as unknown) : null,
          }
        : null,
    });
  });
}
