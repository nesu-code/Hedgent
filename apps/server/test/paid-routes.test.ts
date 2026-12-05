import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { openState, inWriteTransaction, startPayment, completeSnapshotSale, markConfirmed, markRunning, completeInference } from '../src/state/db.js';
import { registerInferenceRoutes } from '../src/payments/inference.js';
import { registerSnapshotRoutes } from '../src/payments/snapshots.js';
import type { PaymentRail } from '../src/payments/rail.js';
import type { LlmConfig } from '../src/llm/gateway.js';
import type { InferenceConfig, SnapshotSalesConfig } from '../src/config.js';
import { initBenchmarkStore, stageSnapshot, attachSnapshotAnchor } from '../src/benchmark/store.js';
import { parseManifest, parseObservation, createSnapshot } from '../src/benchmark/index.js';
import type { PaymentPayload, PaymentRequirements } from '@x402/core/types';

const TOKEN = 'test-token-that-is-long-enough-32chars';
const TXID = '0.0.7162784-1699564800-000000123';
const TXID2 = '0.0.7162784-1699564800-000000999';
const JOB = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

const inferenceConfig: InferenceConfig = {
  routeToken: TOKEN,
  priceMicros: 250_000n,
  payeeAccountId: '0.0.8011510',
  payerAccountId: '0.0.7326075',
  llm: { provider: 'openai', apiKey: 'test-key' },
  model: 'test-model',
  publicOrigin: 'http://localhost:3001',
};

const snapshotConfig: SnapshotSalesConfig = {
  buyerAccountId: '0.0.9900001',
  payeeAccountId: '0.0.8011510',
  priceMicros: 100_000n,
  publicOrigin: 'http://localhost:3001',
};

interface RailControls {
  verifyCount: number;
  settleCount: number;
  confirmCount: number;
  txByHeader: Map<string, string>;
  confirmResults: (object | null)[];
  settleThrows: boolean;
}

function mockRail(controls: Partial<RailControls> = {}) {
  const state: RailControls = {
    verifyCount: 0,
    settleCount: 0,
    confirmCount: 0,
    txByHeader: new Map(),
    confirmResults: [],
    settleThrows: false,
    ...controls,
  };
  const rail: PaymentRail = {
    readSignedPayment: (header: string) => {
      const tx = state.txByHeader.get(header) ?? TXID;
      return { payload: { x402Version: 2 } as unknown as PaymentPayload, transactionId: tx };
    },
    verifySignedPayment: async (_payload: PaymentPayload, _terms: PaymentRequirements) => {
      state.verifyCount++;
      return '0.0.7326075';
    },
    submitSignedPayment: async () => {
      state.settleCount++;
      if (state.settleThrows) throw new Error('ambiguous');
    },
    confirmHederaPayment: async () => {
      state.confirmCount++;
      const next = state.confirmResults.length > 0 ? state.confirmResults.shift() : null;
      if (next === undefined || next === null) return null;
      return next as never;
    },
  };
  return { rail, state };
}

function buyerRail(controls: Partial<RailControls> = {}) {
  const base = mockRail(controls);
  const inner = base.rail;
  base.rail = {
    ...inner,
    verifySignedPayment: async () => {
      base.state.verifyCount++;
      return '0.0.9900001';
    },
  };
  return base;
}

function memDb() {
  return openState(':memory:');
}

function inferenceApp(rail: PaymentRail, provider?: (model: string, llm: LlmConfig) => Promise<{ inputTokens: number; outputTokens: number }>) {
  const db = memDb();
  const app = new Hono();
  registerInferenceRoutes(app, db, inferenceConfig, rail, provider ?? (async () => ({ inputTokens: 10, outputTokens: 20 })));
  return { app, db };
}

function post(jobId: string, signature?: string, token: string | null = TOKEN) {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (signature) headers['payment-signature'] = signature;
  return new Request(`http://localhost/v1/inference/${jobId}`, { method: 'POST', headers });
}

const confirmed = { transactionId: TXID, consensusTimestamp: '1699564800.000000123', payerAccountId: '0.0.7326075', payeeAccountId: '0.0.8011510', amountMicros: 250_000n };

test('inference happy path: fulfilled once, repeat exact bytes returns same receipt without second settle/provider', async () => {
  const { rail, state } = mockRail({ confirmResults: [confirmed] });
  let providerCalls = 0;
  const { app } = inferenceApp(rail, async () => {
    providerCalls++;
    return { inputTokens: 10, outputTokens: 20 };
  });

  const first = await app.request(post(JOB, 'sig-a'));
  assert.equal(first.status, 200);
  const body = await first.json();
  assert.equal(body.transactionId, TXID);
  assert.equal(body.inputTokens, 10);
  assert.ok(first.headers.get('payment-response'));

  const second = await app.request(post(JOB, 'sig-a'));
  assert.equal(second.status, 200);
  const body2 = await second.json();
  assert.deepEqual(body2, body, 'same receipt bytes');
  assert.equal(state.settleCount, 1, 'settle never repeated');
  assert.equal(state.verifyCount, 1, 'verify never repeated for known payment');
  assert.equal(providerCalls, 1, 'provider never repeated');
});

test('inference same job different tx is 409', async () => {
  const { rail, state } = mockRail({ confirmResults: [confirmed] });
  state.txByHeader.set('sig-b', TXID2);
  const { app } = inferenceApp(rail);
  assert.equal((await app.request(post(JOB, 'sig-a'))).status, 200);
  const conflict = await app.request(post(JOB, 'sig-b'));
  assert.equal(conflict.status, 409);
  assert.equal(state.settleCount, 1);
});

test('inference 202 while mirror pending, retry same bytes does not duplicate settle', async () => {
  const { rail, state } = mockRail({ confirmResults: [null, confirmed] });
  const { app } = inferenceApp(rail);
  const pending = await app.request(post(JOB, 'sig-a'));
  assert.equal(pending.status, 202);
  assert.ok(pending.headers.get('retry-after'));
  const done = await app.request(post(JOB, 'sig-a'));
  assert.equal(done.status, 200);
  assert.equal(state.settleCount, 1, 'exactly one settle across retries');
  assert.equal(state.verifyCount, 1);
});

test('inference provider failure keeps RUNNING and never retries provider', async () => {
  const { rail } = mockRail({ confirmResults: [confirmed] });
  let providerCalls = 0;
  const { app } = inferenceApp(rail, async () => {
    providerCalls++;
    throw new Error('provider down');
  });
  const res = await app.request(post(JOB, 'sig-a'));
  assert.equal(res.status, 503);
  const retry = await app.request(post(JOB, 'sig-a'));
  assert.equal(retry.status, 409, 'RUNNING reconciles manually');
  assert.equal(providerCalls, 1);
});

test('inference unauthorized is 401 and touches no upstream', async () => {
  const { rail, state } = mockRail();
  const { app } = inferenceApp(rail);
  const res = await app.request(post(JOB, 'sig-a', 'wrong-token-wrong-token-wrong-token'));
  assert.equal(res.status, 401);
  const free = await app.request(post(JOB));
  assert.equal(free.status, 402, 'no signature is a challenge, not free fulfillment');
  assert.equal(state.verifyCount + state.settleCount + state.confirmCount, 0);
});

// ---- snapshot pilot ----

const NOW = 1_750_000_000;
const manifestInput = {
  v: 1, seriesId: 'hedgent-ai-cost-v1', mode: 'live', modelSku: 'gpt-5-mini',
  llmSource: 'https://openai.com/api/pricing/', gpuSku: 'h100', gpuSource: 'https://example.com/gpu',
  inputTokens: 1000, outputTokens: 500,
  baselineInputRateMicros: '250000', baselineOutputRateMicros: '2000000', baselineGpuHourlyMicros: '2000000',
  expiry: 1_800_000_000, observationWindowSeconds: 3600, maxAgeSeconds: 86400, lowerE6: '800000', upperE6: '1200000',
} as const;

function snapshotDb() {
  const db = memDb();
  initBenchmarkStore(db);
  const manifest = parseManifest({ ...manifestInput });
  const observation = parseObservation({
    observedAt: NOW - 60, sourceObservedAt: NOW - 120,
    inputRateMicros: '250000', outputRateMicros: '2000000', gpuHourlyMicros: '2000000',
  });
  const snapshot = createSnapshot(manifest, observation, NOW);
  stageSnapshot(db, manifest, snapshot);
  // handcrafted HCS metadata — test fixture only, never a real consensus claim
  attachSnapshotAnchor(db, snapshot.evidenceHash, { topicId: '0.0.5555', sequence: '9', transactionId: '0.0.1-1750000000-000000001' });
  return { db, manifest, snapshot };
}

function snapshotApp(rail: PaymentRail, config: SnapshotSalesConfig | null = snapshotConfig) {
  const { db, snapshot } = snapshotDb();
  const app = new Hono();
  registerSnapshotRoutes(app, db, config, rail);
  return { app, db, snapshot };
}

function get(round: string, signature?: string) {
  const headers: Record<string, string> = {};
  if (signature) headers['payment-signature'] = signature;
  return new Request(`http://localhost/v1/index/snapshots/${round}`, { headers });
}

test('pilot: unknown round is 404 before any challenge; invalid hash 400', async () => {
  const { rail } = buyerRail();
  const { app } = snapshotApp(rail);
  const unknown = await app.request(get('0x' + 'ab'.repeat(32)));
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error, 'snapshot_not_found');
  const bad = await app.request(get('not-a-hash'));
  assert.equal(bad.status, 400);
});

test('pilot: anchored round challenges, accepts, fulfills; repeat returns same receipt with no re-debit', async () => {
  const buyerConfirmed = { transactionId: TXID, consensusTimestamp: '1699564800.000000123', payerAccountId: '0.0.9900001', payeeAccountId: '0.0.8011510', amountMicros: 100_000n };
  const { rail, state } = buyerRail({ confirmResults: [buyerConfirmed] });
  const { app, snapshot } = snapshotApp(rail);
  const round = snapshot.evidenceHash;

  const challenge = await app.request(get(round));
  assert.equal(challenge.status, 402);
  assert.ok(challenge.headers.get('payment-required'));

  const paid = await app.request(get(round, 'buyer-sig'));
  assert.equal(paid.status, 200);
  const body = await paid.json();
  assert.equal(body.round, round);
  assert.equal(body.packet.evidenceHash, round);
  assert.equal(typeof body.packet.canonicalSnapshot, 'string');
  assert.equal(body.packet.anchor.topicId, '0.0.5555');
  assert.equal(body.purchase.transactionId, TXID);
  assert.equal(body.purchase.amountMicros, '100000');
  assert.ok(paid.headers.get('payment-response'));
  assert.equal(body.packet.snapshot.retrieval, 'operator-recorded');

  const repeat = await app.request(get(round, 'buyer-sig'));
  assert.equal(repeat.status, 200);
  const body2 = await repeat.json();
  assert.deepEqual(body2.purchase, body.purchase, 'same receipt');
  assert.equal(state.settleCount, 1, 'no re-debit');
  assert.equal(state.verifyCount, 1, 'no re-verify for known sale');
});

test('pilot: non-buyer payer rejected with 403 against discovered payer', async () => {
  const { rail, state } = buyerRail();
  rail.verifySignedPayment = async () => {
    state.verifyCount++;
    return '0.0.1111111'; // not the allowlisted buyer
  };
  const { app, snapshot } = snapshotApp(rail);
  const res = await app.request(get(snapshot.evidenceHash, 'sig'));
  assert.equal(res.status, 403);
});

test('books: 404 without seller config; ledger counts only seller-linked rows with consensus', async () => {
  const { rail } = buyerRail();
  const noSeller = new Hono();
  registerSnapshotRoutes(noSeller, memDb(), null, rail);
  const missing = await noSeller.request(new Request('http://localhost/v1/books'));
  assert.equal(missing.status, 404);

  const { app, db } = snapshotApp(rail);
  // seed one fulfilled sale to the seller and one fulfilled inference cost debited by the seller
  inWriteTransaction(db, () => {
    startPayment(db, { txId: TXID, kind: 'snapshot', resourceId: 'round-x:0.0.9900001', payer: '0.0.9900001', payee: '0.0.8011510', amountMicros: 100_000n });
    startPayment(db, { txId: TXID2, kind: 'inference', resourceId: 'job-y', payer: '0.0.8011510', payee: '0.0.8011510', amountMicros: 250_000n });
  });
  completeSnapshotSale(db, TXID, '1699564800.000000123', 1_700_000_000);
  markConfirmed(db, TXID2, '1699564800.000000999');
  markRunning(db, TXID2);
  completeInference(db, TXID2, 5, 7, 1_700_000_001);

  const res = await app.request(new Request('http://localhost/v1/books'));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.period, 'all-recorded');
  assert.equal(body.scope, 'confirmed-testnet-usdc-only');
  assert.equal(body.qualification, 'not-assessed');
  assert.equal(body.revenueMicros, '100000');
  assert.equal(body.expenseMicros, '250000');
  assert.equal(body.revenue.length, 1);
  assert.equal(body.revenue[0].payerAccountId, '0.0.9900001');
  assert.equal(body.expenses.length, 1);
  assert.equal(body.expenses[0].payerAccountId, '0.0.8011510');
  assert.match(body.revenue[0].hashscanUrl, /^https:\/\/hashscan\.io\/testnet\/transaction\//);
});
