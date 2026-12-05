import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { openState } from '../src/state/db.js';
import { registerSnapshotRoutes } from '../src/payments/snapshots.js';
import { BuyerStop, buySnapshot } from '../src/payments/snapshot-buyer.js';
import { challengeHeaders, exactUsdcTerms } from '../src/payments/x402.js';
import type { PaymentRail } from '../src/payments/rail.js';
import type { ClosedSnapshotSalesConfig } from '../src/config.js';
import { initBenchmarkStore, stageSnapshot, attachSnapshotAnchor } from '../src/benchmark/store.js';
import { parseManifest, parseObservation, createSnapshot } from '../src/benchmark/index.js';

const NOW = 1_750_000_000;
const TXID = '0.0.9900001-1699564800-000000123';
const config: ClosedSnapshotSalesConfig = {
  buyerAccountId: '0.0.9900001',
  payeeAccountId: '0.0.8011510',
  priceMicros: 100_000n,
  publicOrigin: 'http://localhost:3001',
};

function seller() {
  const db = openState(':memory:');
  initBenchmarkStore(db);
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
  let settles = 0;
  const rail: PaymentRail = {
    readSignedPayment: () => ({ payload: { x402Version: 2 } as never, transactionId: TXID }),
    verifySignedPayment: async () => config.buyerAccountId,
    submitSignedPayment: async () => {
      settles++;
    },
    confirmHederaPayment: async () =>
      ({ transactionId: TXID, consensusTimestamp: '1699564800.000000123', payerAccountId: config.buyerAccountId, payeeAccountId: config.payeeAccountId, amountMicros: config.priceMicros }) as never,
  };
  const app = new Hono();
  registerSnapshotRoutes(app, db, config, rail);
  return { app, db, snapshot, settles: () => settles };
}

/** A fetch that talks to the in-process seller app and counts requests by kind. */
function harness() {
  const s = seller();
  const calls = { unsigned: 0, signed: 0 };
  const sigsSeen: string[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const sig = (init?.headers as Record<string, string> | undefined)?.['payment-signature'];
    if (sig) {
      calls.signed++;
      sigsSeen.push(sig);
    } else calls.unsigned++;
    return s.app.request(new Request(url, { headers: init?.headers }));
  }) as typeof fetch;
  let signCount = 0;
  const sign = async () => `signed-bytes-${++signCount}`;
  const dir = mkdtempSync(path.join(tmpdir(), 'buyer-'));
  const base = {
    round: s.snapshot.evidenceHash,
    origin: config.publicOrigin,
    payerAccountId: config.buyerAccountId,
    payeeAccountId: config.payeeAccountId,
    priceMicros: config.priceMicros,
    privateKey: 'unused',
    signatureDir: dir,
    fetchFn,
    sign,
    validate: (() => ({ payload: {} as never, transactionId: TXID })) as never,
  };
  return { s, calls, sigsSeen, dir, base, signCount: () => signCount };
}

test('buyer: purchases once, prints receipt + evidenceHash + indexE6, persists signature 0o600', async () => {
  const h = harness();
  // The mock seller needs a challenge header on unsigned requests; the real route emits it.
  const purchase = await buySnapshot(h.base);
  assert.equal(purchase.transactionId, TXID);
  assert.equal(purchase.evidenceHash, h.s.snapshot.evidenceHash);
  assert.equal(purchase.indexE6, h.s.snapshot.indexE6);
  assert.equal(purchase.amountMicros, '100000');
  const file = path.join(h.dir, `snapshot-${h.s.snapshot.evidenceHash}.payment-signature`);
  assert.equal(readFileSync(file, 'utf8'), 'signed-bytes-1');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(h.s.settles(), 1);
});

test('buyer: rerun reuses the persisted bytes, never signs a second payment, no re-settle', async () => {
  const h = harness();
  await buySnapshot(h.base);
  const again = await buySnapshot(h.base);
  assert.equal(again.transactionId, TXID);
  assert.equal(h.signCount(), 1, 'signed exactly once');
  assert.equal(h.calls.unsigned, 1, 'challenge fetched only the first time');
  assert.deepEqual(h.sigsSeen, ['signed-bytes-1', 'signed-bytes-1']);
  assert.equal(h.s.settles(), 1, 'seller settled exactly once');
  assert.equal(readdirSync(h.dir).length, 1);
});

test('buyer: a 202 stops and a later retry sends the same persisted bytes', async () => {
  const h = harness();
  let pending = true;
  const inner = h.base.fetchFn;
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const sig = (init?.headers as Record<string, string> | undefined)?.['payment-signature'];
    if (sig && pending) {
      h.sigsSeen.push(sig);
      return new Response(JSON.stringify({ error: 'settlement_unconfirmed' }), { status: 202 });
    }
    return inner(url, init);
  }) as typeof fetch;
  await assert.rejects(buySnapshot({ ...h.base, fetchFn }), BuyerStop);
  pending = false;
  await buySnapshot({ ...h.base, fetchFn });
  assert.equal(h.signCount(), 1);
  assert.ok(h.sigsSeen.every((s) => s === 'signed-bytes-1'));
});

test('buyer: terms mismatch on stored signature stops without regenerating', async () => {
  const h = harness();
  await buySnapshot(h.base);
  const validate = (() => {
    throw new Error('terms mismatch');
  }) as never;
  await assert.rejects(buySnapshot({ ...h.base, validate }), /will not regenerate/);
  assert.equal(h.signCount(), 1);
});

test('buyer: bad challenge terms sign nothing and persist nothing', async () => {
  const h = harness();
  const sign = async () => {
    throw new Error('advertised terms do not match');
  };
  await assert.rejects(buySnapshot({ ...h.base, sign }), /nothing signed/);
  assert.equal(readdirSync(h.dir).length, 0);
  assert.equal(h.calls.signed, 0);
});

test('buyer: artifact for a different round is rejected', async () => {
  const h = harness();
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const sig = (init?.headers as Record<string, string> | undefined)?.['payment-signature'];
    if (!sig) return new Response('{}', { status: 402, headers: challengeHeaders(url, exactUsdcTerms(config.payeeAccountId, config.priceMicros)) });
    return new Response(
      JSON.stringify({ packet: { evidenceHash: '0x' + '00'.repeat(32), canonicalSnapshot: '{}' }, purchase: { transactionId: TXID, amountMicros: '100000' } }),
      { status: 200 }
    );
  }) as typeof fetch;
  await assert.rejects(buySnapshot({ ...h.base, fetchFn }), /does not match the purchased round/);
});

test('buyer: malformed round is refused before any request', async () => {
  const h = harness();
  await assert.rejects(buySnapshot({ ...h.base, round: 'nope' }), BuyerStop);
  assert.equal(h.calls.unsigned + h.calls.signed, 0);
});
