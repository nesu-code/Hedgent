import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import type { AdvisorConfig } from '../src/config.js';
import { parseBuilderAccounts, registerBooksRoutes } from '../src/payments/books.js';
import { openState } from '../src/state/db.js';

const SELLER = '0.0.1001';
const BUILDER = '0.0.2002';
const OUTSIDER = '0.0.3003';

function seeded() {
  const db = openState(':memory:');
  const insert = db.prepare(
    `INSERT INTO payments (tx_id, kind, resource_id, payer, payee, amount_micros, state, consensus_timestamp, fulfilled_at)
     VALUES (?, 'advice', ?, ?, ?, ?, 'FULFILLED', ?, 1)`
  );
  insert.run('0.0.7162784-1699564800-000000001', 'a', BUILDER, SELLER, 20000, '1699564800.000000001');
  insert.run('0.0.7162784-1699564801-000000002', 'b', OUTSIDER, SELLER, 20000, '1699564801.000000002');
  return db;
}
const advisor = { payeeAccountId: SELLER } as AdvisorConfig;

test('declared builder accounts are listed separately and never counted as independent revenue', async () => {
  const app = new Hono();
  registerBooksRoutes(app, seeded(), null, advisor, new Set([BUILDER]));
  const books = await (await app.request('/v1/books')).json();
  assert.equal(books.adviceSales.saleCount, 1);
  assert.equal(books.adviceSales.sales[0].payerAccountId, OUTSIDER);
  assert.equal(books.adviceSales.builderOwned.saleCount, 1);
  assert.equal(books.netMeasured.independentRevenueMicros, '20000');
  assert.equal(books.netMeasured.builderAccountsConfigured, true);
  assert.equal(books.qualification, 'declared-builder-accounts-excluded');
});

test('without a declaration the ledger does not claim independence', async () => {
  const app = new Hono();
  registerBooksRoutes(app, seeded(), null, advisor);
  const books = await (await app.request('/v1/books')).json();
  assert.equal(books.adviceSales.saleCount, 2);
  assert.equal(books.netMeasured.builderAccountsConfigured, false);
  assert.equal(books.qualification, 'not-assessed');
});

test('BUILDER_ACCOUNT_IDS parsing is strict', () => {
  assert.deepEqual([...parseBuilderAccounts({ BUILDER_ACCOUNT_IDS: ' 0.0.5 , 0.0.6 ' })], ['0.0.5', '0.0.6']);
  assert.equal(parseBuilderAccounts({}).size, 0);
  assert.throws(() => parseBuilderAccounts({ BUILDER_ACCOUNT_IDS: '0.0.5,abc' }), /invalid account id/);
});
