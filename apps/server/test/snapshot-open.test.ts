import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { openState } from '../src/state/db.js';
import { registerSnapshotRoutes } from '../src/payments/snapshots.js';
import { readSignedPayment, exactUsdcTerms } from '../src/payments/x402.js';
import type { PaymentRail } from '../src/payments/rail.js';
import { resolveSnapshotSalesConfig, type SnapshotSalesConfig } from '../src/config.js';
import { initBenchmarkStore, stageSnapshot, attachSnapshotAnchor } from '../src/benchmark/store.js';
import { parseManifest, parseObservation, createSnapshot } from '../src/benchmark/index.js';
import type { PaymentPayload } from '@x402/core/types';

const PAYEE = '0.0.8011510';
const PAYER_A = '0.0.9900001';
const PAYER_B = '0.0.9900002';
const TX_A = '0.0.7162784-1699564800-000000001';
const TX_B = '0.0.7162784-1699564800-000000002';
const NOW = 1_750_000_000;

const openConfig: SnapshotSalesConfig = {
  open: true,
  payeeAccountId: PAYEE,
  priceMicros: 100_000n,
  publicOrigin: 'http://localhost:3001',
};

const manifestInput = {
  v: 1, seriesId: 'hedgent-ai-cost-v1', mode: 'live', modelSku: 'gpt-5-mini',
  llmSource: 'https://openai.com/api/pricing/', gpuSku: 'h100', gpuSource: 'https://example.com/gpu',
  inputTokens: 1000, outputTokens: 500,
  baselineInputRateMicros: '250000', baselineOutputRateMicros: '2000000', baselineGpuHourlyMicros: '2000000',
  expiry: 1_800_000_000, observationWindowSeconds: 3600, maxAgeSeconds: 86400, lowerE6: '800000', upperE6: '1200000',
} as const;

/**
 * Header convention for the mocked rail: `<payer>|<txId>` names the payer the
 * facilitator will "discover" and the tx id the payload decodes to. `bad-*`
 * headers fail verification. `real:<base64>` headers go through the real
 * strict reader so term mismatches are exercised for real.
 */
function setup(config: SnapshotSalesConfig = openConfig) {
  const db = openState(':memory:');
  initBenchmarkStore(db);
  const manifest = parseManifest({ ...manifestInput });
  const observation = parseObservation({
    observedAt: NOW - 60, sourceObservedAt: NOW - 120,
    inputRateMicros: '250000', outputRateMicros: '2000000', gpuHourlyMicros: '2000000',
  });
  const snapshot = createSnapshot(manifest, observation, NOW);
  stageSnapshot(db, manifest, snapshot);
  attachSnapshotAnchor(db, snapshot.evidenceHash, { topicId: '0.0.5555', sequence: '9', transactionId: '0.0.1-1750000000-000000001' });

  const counts = { verify: 0, settle: 0 };
  const confirmFor = new Map<string, object>();
  const rail: PaymentRail = {
    readSignedPayment: (header, url, terms) => {
      if (header.startsWith('real:')) return readSignedPayment(header.slice(5), url, terms);
      return { payload: { x402Version: 2, header } as unknown as PaymentPayload, transactionId: header.split('|')[1] };
    },
    verifySignedPayment: async (payload) => {
      counts.verify++;
      const header = (payload as unknown as { header: string }).header;
      if (header.startsWith('bad')) throw new Error('invalid');
      return header.split('|')[0];
    },
    submitSignedPayment: async () => {
      counts.settle++;
    },
    confirmHederaPayment: async (txId, expected) => {
      const hit = confirmFor.get(txId) as { payerAccountId: string; payeeAccountId: string; amountMicros: bigint } | undefined;
      if (!hit) return null;
      if (hit.payerAccountId !== expected.payerAccountId || hit.payeeAccountId !== expected.payeeAccountId || hit.amountMicros !== expected.amountMicros) return null;
      return { transactionId: txId, consensusTimestamp: '1699564800.000000123', ...hit } as never;
    },
  };
  const app = new Hono();
  registerSnapshotRoutes(app, db, config, rail);
  const confirmOk = (tx: string, payer: string, amountMicros = 100_000n) =>
    confirmFor.set(tx, { payerAccountId: payer, payeeAccountId: PAYEE, amountMicros });
  return { app, db, round: snapshot.evidenceHash, counts, confirmOk };
}

const get = (round: string, sig?: string) =>
  new Request(`http://localhost/v1/index/snapshots/${round}`, { headers: sig ? { 'payment-signature': sig } : {} });

test('open: two different payers each buy the same round once; stored per payer', async () => {
  const { app, db, round, counts, confirmOk } = setup();
  confirmOk(TX_A, PAYER_A);
  confirmOk(TX_B, PAYER_B);
  const a = await app.request(get(round, `${PAYER_A}|${TX_A}`));
  const b = await app.request(get(round, `${PAYER_B}|${TX_B}`));
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal((await a.json()).purchase.transactionId, TX_A);
  assert.equal((await b.json()).purchase.transactionId, TX_B);
  assert.equal(counts.settle, 2);
  const rows = db.prepare(`SELECT resource_id, payer, state FROM payments ORDER BY payer`).all() as Record<string, string>[];
  assert.deepEqual(rows.map((r) => [r.resource_id, r.payer, r.state]), [
    [`${round}:${PAYER_A}`, PAYER_A, 'FULFILLED'],
    [`${round}:${PAYER_B}`, PAYER_B, 'FULFILLED'],
  ]);
});

test('open: replay by the same payer returns the stored receipt without a second debit', async () => {
  const { app, round, counts, confirmOk } = setup();
  confirmOk(TX_A, PAYER_A);
  const first = await (await app.request(get(round, `${PAYER_A}|${TX_A}`))).json();
  const again = await app.request(get(round, `${PAYER_A}|${TX_A}`));
  assert.equal(again.status, 200);
  assert.deepEqual((await again.json()).purchase, first.purchase);
  assert.equal(counts.settle, 1);
});

test('open: a second, different payment by the same payer for the same round is a 409, never a second debit', async () => {
  const { app, round, counts, confirmOk } = setup();
  confirmOk(TX_A, PAYER_A);
  assert.equal((await app.request(get(round, `${PAYER_A}|${TX_A}`))).status, 200);
  const dup = await app.request(get(round, `${PAYER_A}|${TX_B}`));
  assert.equal(dup.status, 409);
  assert.equal(counts.settle, 1);
});

test('open: payer comes only from verification; forged payload for another payer tx id cannot read their receipt', async () => {
  const { app, round, confirmOk } = setup();
  confirmOk(TX_A, PAYER_A);
  assert.equal((await app.request(get(round, `${PAYER_A}|${TX_A}`))).status, 200);
  // Attacker reuses A's public tx id but cannot pass verification.
  const forged = await app.request(get(round, `bad|${TX_A}`));
  assert.equal(forged.status, 402);
  // Attacker verified as B but claims A's tx id: reserved under B, never confirms as B.
  const claim = await app.request(get(round, `${PAYER_B}|${TX_A}`));
  assert.equal(claim.status, 409);
});

test('open: wrong amount on chain is never fulfilled', async () => {
  const { app, db, round, confirmOk } = setup();
  confirmOk(TX_A, PAYER_A, 1n);
  const res = await app.request(get(round, `${PAYER_A}|${TX_A}`));
  assert.equal(res.status, 202);
  const row = db.prepare(`SELECT state FROM payments`).get() as { state: string };
  assert.equal(row.state, 'SETTLING');
});

test('open: wrong payee or amount in the signed terms is rejected by the strict reader', async () => {
  const { app, round, counts } = setup();
  const resource = { url: `http://localhost:3001/v1/index/snapshots/${round}`, description: 'Hedgent paid resource', mimeType: 'application/json' };
  const mk = (terms: object) =>
    'real:' + Buffer.from(JSON.stringify({ x402Version: 2, resource, accepted: terms, payload: { transaction: 'AAAA' } })).toString('base64');
  const wrongAmount = exactUsdcTerms(PAYEE, 1n);
  const wrongPayee = exactUsdcTerms('0.0.1234567', 100_000n);
  assert.equal((await app.request(get(round, mk(wrongAmount)))).status, 400);
  assert.equal((await app.request(get(round, mk(wrongPayee)))).status, 400);
  assert.equal(counts.verify + counts.settle, 0);
});

test('open: no signature is a challenge; unknown round is 404', async () => {
  const { app, round } = setup();
  assert.equal((await app.request(get(round))).status, 402);
  assert.equal((await app.request(get('0x' + 'ab'.repeat(32)))).status, 404);
});

test('open: per-payer rate limit returns 429 after 30 requests in a minute, other payers unaffected', async () => {
  const { app, round, confirmOk } = setup();
  confirmOk(TX_A, PAYER_A);
  confirmOk(TX_B, PAYER_B);
  for (let i = 0; i < 30; i++) assert.equal((await app.request(get(round, `${PAYER_A}|${TX_A}`))).status, 200);
  assert.equal((await app.request(get(round, `${PAYER_A}|${TX_A}`))).status, 429);
  assert.equal((await app.request(get(round, `${PAYER_B}|${TX_B}`))).status, 200);
});

test('closed mode is unchanged: only the allowlisted buyer, others get 403', async () => {
  const closed = setup({ buyerAccountId: PAYER_A, payeeAccountId: PAYEE, priceMicros: 100_000n, publicOrigin: 'http://localhost:3001' });
  closed.confirmOk(TX_A, PAYER_A);
  assert.equal((await closed.app.request(get(closed.round, `${PAYER_B}|${TX_B}`))).status, 403);
  assert.equal((await closed.app.request(get(closed.round, `${PAYER_A}|${TX_A}`))).status, 200);
});

test('books: indexDataSales lists distinct external payers with totals', async () => {
  const { app, round, confirmOk } = setup();
  confirmOk(TX_A, PAYER_A);
  confirmOk(TX_B, PAYER_B);
  await app.request(get(round, `${PAYER_A}|${TX_A}`));
  await app.request(get(round, `${PAYER_B}|${TX_B}`));
  await app.request(get(round, `${PAYER_B}|${TX_B}`));
  const books = await (await app.request(new Request('http://localhost/v1/books'))).json();
  const section = books.indexDataSales;
  assert.equal(section.distinctBuyers, 2);
  assert.equal(section.saleCount, 2);
  assert.equal(section.totalMicros, '200000');
  assert.deepEqual(section.sales.map((s: { payerAccountId: string }) => s.payerAccountId).sort(), [PAYER_A, PAYER_B]);
  assert.deepEqual(Object.keys(section.sales[0]).sort(), ['amountMicros', 'consensusTimestamp', 'hashscanUrl', 'payeeAccountId', 'payerAccountId', 'transactionId']);
  assert.match(section.sales[0].hashscanUrl, /^https:\/\/hashscan\.io\/testnet\/transaction\//);
  assert.equal(books.revenueMicros, '200000');
});

test('books: seller-as-payer sales are excluded from indexDataSales; empty ledger reports zero', async () => {
  const { app, db, round } = setup();
  const empty = await (await app.request(new Request('http://localhost/v1/books'))).json();
  assert.deepEqual(empty.indexDataSales, { distinctBuyers: 0, saleCount: 0, totalMicros: '0', sales: [], builderOwned: { distinctBuyers: 0, saleCount: 0, totalMicros: '0' } });
  db.prepare(
    `INSERT INTO payments (tx_id, kind, resource_id, payer, payee, amount_micros, state, consensus_timestamp, fulfilled_at)
     VALUES (?, 'snapshot', ?, ?, ?, 100000, 'FULFILLED', '1699564800.000000123', 1)`
  ).run(TX_A, `${round}:${PAYEE}`, PAYEE, PAYEE);
  const books = await (await app.request(new Request('http://localhost/v1/books'))).json();
  assert.equal(books.indexDataSales.distinctBuyers, 0);
  assert.equal(books.revenue.length, 1);
});

test('config: open mode needs payee, price and origin; buyer id is optional and forbidden', () => {
  const base = { HEDGENT_PUBLIC_ORIGIN: 'http://localhost:3001' };
  const open = resolveSnapshotSalesConfig({ ...base, SNAPSHOT_OPEN: 'true', SNAPSHOT_PAYEE_ID: PAYEE, SNAPSHOT_PRICE_MICROS: '100000' });
  assert.equal(open?.open, true);
  assert.equal(open?.buyerAccountId, undefined);
  assert.throws(() => resolveSnapshotSalesConfig({ ...base, SNAPSHOT_OPEN: 'true' }), /Partial snapshot sales configuration; missing: SNAPSHOT_PAYEE_ID, SNAPSHOT_PRICE_MICROS/);
  assert.throws(() => resolveSnapshotSalesConfig({ ...base, SNAPSHOT_OPEN: 'true', SNAPSHOT_PAYEE_ID: PAYEE }), /missing: SNAPSHOT_PRICE_MICROS/);
  assert.throws(
    () => resolveSnapshotSalesConfig({ ...base, SNAPSHOT_OPEN: 'true', SNAPSHOT_PAYEE_ID: PAYEE, SNAPSHOT_PRICE_MICROS: '1', SNAPSHOT_BUYER_ID: PAYER_A }),
    /must not be set/
  );
  assert.throws(() => resolveSnapshotSalesConfig({ ...base, SNAPSHOT_OPEN: 'yes' }), /SNAPSHOT_OPEN/);
});

test('config: closed default still requires all three keys; SNAPSHOT_OPEN=false is the default', () => {
  const base = { HEDGENT_PUBLIC_ORIGIN: 'http://localhost:3001' };
  assert.equal(resolveSnapshotSalesConfig({}), null);
  assert.equal(resolveSnapshotSalesConfig({ SNAPSHOT_OPEN: 'false' }), null);
  assert.throws(() => resolveSnapshotSalesConfig({ ...base, SNAPSHOT_PAYEE_ID: PAYEE, SNAPSHOT_PRICE_MICROS: '1' }), /missing: SNAPSHOT_BUYER_ID/);
  assert.throws(() => resolveSnapshotSalesConfig({ ...base, SNAPSHOT_OPEN: 'false', SNAPSHOT_BUYER_ID: PAYER_A }), /missing: SNAPSHOT_PAYEE_ID, SNAPSHOT_PRICE_MICROS/);
  const closed = resolveSnapshotSalesConfig({ ...base, SNAPSHOT_BUYER_ID: PAYER_A, SNAPSHOT_PAYEE_ID: PAYEE, SNAPSHOT_PRICE_MICROS: '1' });
  assert.equal(closed?.buyerAccountId, PAYER_A);
});
