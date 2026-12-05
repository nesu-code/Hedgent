import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { openState, inWriteTransaction, startPayment, markConfirmed, markRunning, completeInference } from '../src/state/db.js';
import { registerSnapshotRoutes } from '../src/payments/snapshots.js';
import { registerProofRoutes } from '../src/agent/proof-routes.js';
import { buySnapshot } from '../src/payments/snapshot-buyer.js';
import type { PaymentRail } from '../src/payments/rail.js';
import type { ClosedSnapshotSalesConfig } from '../src/config.js';
import { initBenchmarkStore, stageSnapshot, attachSnapshotAnchor } from '../src/benchmark/store.js';
import { initHedgeStore, claimHedgeRun } from '../src/agent/store.js';
import { parseManifest, parseObservation, createSnapshot } from '../src/benchmark/index.js';

const NOW = 1_750_000_000;
const HEDGER = '0.0.9900001';
const SNAP_TX = '0.0.9900001-1699564800-000000123';
const INF_TX = '0.0.9900001-1699564800-000000777';
const JOB = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const config: ClosedSnapshotSalesConfig = {
  buyerAccountId: HEDGER,
  payeeAccountId: '0.0.8011510',
  priceMicros: 100_000n,
  publicOrigin: 'http://localhost:3001',
};

function setup() {
  const db = openState(':memory:');
  initBenchmarkStore(db);
  initHedgeStore(db);
  const manifest = parseManifest({
    v: 1, seriesId: 'hedgent-ai-cost-v1', mode: 'live', modelSku: 'gpt-5-mini',
    llmSource: 'https://openai.com/api/pricing/', gpuSku: 'h100', gpuSource: 'https://example.com/gpu',
    inputTokens: 1000, outputTokens: 500,
    baselineInputRateMicros: '250000', baselineOutputRateMicros: '2000000', baselineGpuHourlyMicros: '2000000',
    expiry: 1_800_000_000, observationWindowSeconds: 3600, maxAgeSeconds: 86400, lowerE6: '800000', upperE6: '1200000',
  });
  const snapshot = createSnapshot(
    manifest,
    parseObservation({ observedAt: NOW - 60, sourceObservedAt: NOW - 120, inputRateMicros: '250000', outputRateMicros: '2000000', gpuHourlyMicros: '2000000' }),
    NOW
  );
  stageSnapshot(db, manifest, snapshot);
  attachSnapshotAnchor(db, snapshot.evidenceHash, { topicId: '0.0.5555', sequence: '9', transactionId: '0.0.1-1750000000-000000001' });
  const rail: PaymentRail = {
    readSignedPayment: () => ({ payload: { x402Version: 2 } as never, transactionId: SNAP_TX }),
    verifySignedPayment: async () => HEDGER,
    submitSignedPayment: async () => {},
    confirmHederaPayment: async () =>
      ({ transactionId: SNAP_TX, consensusTimestamp: '1699564800.000000123', payerAccountId: HEDGER, payeeAccountId: config.payeeAccountId, amountMicros: config.priceMicros }) as never,
  };
  const app = new Hono();
  registerSnapshotRoutes(app, db, config, rail);
  registerProofRoutes(app, db);
  return { db, app, snapshot };
}

function hedgeRun(db: ReturnType<typeof openState>, evidenceHash: string, manifestHash: string) {
  inWriteTransaction(db, () => {
    startPayment(db, { txId: INF_TX, kind: 'inference', resourceId: JOB, payer: HEDGER, payee: config.payeeAccountId, amountMicros: 250_000n });
  });
  markConfirmed(db, INF_TX, '1699564800.000000777');
  markRunning(db, INF_TX);
  completeInference(db, INF_TX, 10, 20, 1_700_000_000);
  assert.equal(
    claimHedgeRun(db, {
      paymentTx: INF_TX, jobId: JOB, seriesId: 'hedgent-ai-cost-v1', evidenceHash, manifestHash,
      marketAddress: '0x' + '11'.repeat(20), taker: '0x' + '22'.repeat(20), maker: '0x' + '33'.repeat(20),
    }),
    true
  );
}

test('proof shows no data purchase for a run whose snapshot was never bought', async () => {
  const { db, app, snapshot } = setup();
  hedgeRun(db, snapshot.evidenceHash, snapshot.manifestHash);
  const body = await (await app.request('http://localhost/v1/proof/hedgent-ai-cost-v1')).json();
  assert.equal(body.hedgeRuns[0].dataPurchase, null);
});

test('proof includes the agent x402 data purchase bound to the decided snapshot', async () => {
  const { db, app, snapshot } = setup();
  const fetchFn = (async (url: string, init?: RequestInit) => app.request(new Request(url, { headers: init?.headers }))) as typeof fetch;
  const purchase = await buySnapshot({
    round: snapshot.evidenceHash,
    origin: config.publicOrigin,
    payerAccountId: HEDGER,
    payeeAccountId: config.payeeAccountId,
    priceMicros: config.priceMicros,
    privateKey: 'unused',
    signatureDir: mkdtempSync(path.join(tmpdir(), 'proof-buyer-')),
    fetchFn,
    sign: async () => 'signed-bytes',
    validate: (() => ({ payload: {} as never, transactionId: SNAP_TX })) as never,
  });
  hedgeRun(db, purchase.evidenceHash, snapshot.manifestHash);

  const body = await (await app.request('http://localhost/v1/proof/hedgent-ai-cost-v1')).json();
  const run = body.hedgeRuns[0];
  assert.equal(run.dataPurchase.transactionId, SNAP_TX);
  assert.equal(run.dataPurchase.debitedMicros, '100000');
  assert.equal(run.dataPurchase.consensusTimestamp, '1699564800.000000123');
  assert.equal(run.dataPurchase.evidenceHash, run.evidenceHash);
  assert.equal(run.payment.transactionId, INF_TX);
});
