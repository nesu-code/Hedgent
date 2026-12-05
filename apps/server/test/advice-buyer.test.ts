import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { openState } from '../src/state/db.js';
import { registerAdvisorRoutes } from '../src/payments/advisor.js';
import { buyAdvice } from '../src/payments/advice-buyer.js';
import { BuyerStop } from '../src/payments/snapshot-buyer.js';
import type { PaymentRail } from '../src/payments/rail.js';
import type { AdvisorConfig } from '../src/config.js';
import { initHedgeStore } from '../src/agent/store.js';
import { initMarketStore } from '../src/market/store.js';
import { initBenchmarkStore } from '../src/benchmark/store.js';

const PAYER = '0.0.9900001';
const PAYEE = '0.0.8011510';
const TXID = '0.0.7162784-1699564800-000000123';
const config: AdvisorConfig = { payeeAccountId: PAYEE, priceMicros: 50_000n, publicOrigin: 'http://localhost:3001', model: null, llm: null };
const request = { exposures: [{ id: 'gas', label: 'Gas float', valueUsd: 1000, hurtsWhen: 'up', hedgeRatioPct: 50, kind: 'hbar-usd' }] };

function harness() {
  const db = openState(':memory:');
  initBenchmarkStore(db);
  initHedgeStore(db);
  initMarketStore(db);
  let settles = 0;
  const rail: PaymentRail = {
    readSignedPayment: () => ({ payload: { x402Version: 2 } as never, transactionId: TXID }),
    verifySignedPayment: async () => PAYER,
    submitSignedPayment: async () => {
      settles++;
    },
    confirmHederaPayment: async () => ({ transactionId: TXID, consensusTimestamp: '1699564800.000000123', payerAccountId: PAYER, payeeAccountId: PAYEE, amountMicros: 50_000n }) as never,
  };
  const app = new Hono();
  registerAdvisorRoutes(app, db, config, 200n, rail);
  const calls = { unsigned: 0, signed: 0 };
  const sigsSeen: string[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const sig = (init?.headers as Record<string, string> | undefined)?.['payment-signature'];
    if (sig) {
      calls.signed++;
      sigsSeen.push(sig);
    } else calls.unsigned++;
    assert.equal(init?.method, 'POST');
    return app.request(new Request(url, { method: 'POST', headers: init?.headers, body: init?.body as string }));
  }) as typeof fetch;
  let signCount = 0;
  const dir = mkdtempSync(path.join(tmpdir(), 'advice-buyer-'));
  const base = {
    request,
    origin: config.publicOrigin,
    payerAccountId: PAYER,
    payeeAccountId: PAYEE,
    priceMicros: 50_000n,
    privateKey: 'unused',
    signatureDir: dir,
    fetchFn,
    sign: (async () => `signed-bytes-${++signCount}`) as never,
    validate: (() => ({ payload: {} as never, transactionId: TXID })) as never,
  };
  return { calls, sigsSeen, dir, base, settles: () => settles, signCount: () => signCount };
}

test('advice buyer: buys once, persists the signature 0o600, returns the plan', async () => {
  const h = harness();
  const purchase = await buyAdvice(h.base);
  assert.equal(purchase.advice.length, 1);
  assert.equal(purchase.advice[0].exposureId, 'gas');
  assert.equal(purchase.notAdvice, 'Testnet demo, not financial advice');
  assert.equal(purchase.transactionId, TXID);
  const file = path.join(h.dir, `advice-${purchase.requestHash}.payment-signature`);
  assert.equal(readFileSync(file, 'utf8'), 'signed-bytes-1');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(h.settles(), 1);
});

test('advice buyer: rerun reuses the persisted bytes, never signs or settles twice', async () => {
  const h = harness();
  const first = await buyAdvice(h.base);
  const again = await buyAdvice(h.base);
  assert.deepEqual(again.advice, first.advice);
  assert.equal(h.signCount(), 1);
  assert.equal(h.calls.unsigned, 1);
  assert.deepEqual(h.sigsSeen, ['signed-bytes-1', 'signed-bytes-1']);
  assert.equal(h.settles(), 1);
  assert.equal(readdirSync(h.dir).length, 1);
});

test('advice buyer: a 202 stops and a retry sends the same bytes', async () => {
  const h = harness();
  let pending = true;
  const inner = h.base.fetchFn;
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const sig = (init?.headers as Record<string, string> | undefined)?.['payment-signature'];
    if (sig && pending) return new Response('{}', { status: 202 });
    return inner(url, init);
  }) as typeof fetch;
  await assert.rejects(buyAdvice({ ...h.base, fetchFn }), BuyerStop);
  pending = false;
  await buyAdvice({ ...h.base, fetchFn });
  assert.equal(h.signCount(), 1);
});

test('advice buyer: invalid request, changed terms and a mismatched answer all stop', async () => {
  const h = harness();
  await assert.rejects(buyAdvice({ ...h.base, request: { exposures: [] } }), /invalid request/);
  assert.equal(h.calls.unsigned, 0);

  const refusing = harness();
  await assert.rejects(
    buyAdvice({ ...refusing.base, sign: (async () => { throw new Error('terms'); }) as never }),
    /nothing signed/
  );
  assert.equal(readdirSync(refusing.dir).length, 0);

  const mismatch = harness();
  const fetchFn = (async (_url: string, init?: RequestInit) =>
    (init?.headers as Record<string, string>)['payment-signature']
      ? new Response(JSON.stringify({ advice: [{ exposureId: 'other' }], validForSeconds: 60, notAdvice: 'x' }), { status: 200 })
      : mismatch.base.fetchFn('http://localhost:3001/v1/advise', init)) as typeof fetch;
  await assert.rejects(buyAdvice({ ...mismatch.base, fetchFn }), /does not match the purchased request/);
});
