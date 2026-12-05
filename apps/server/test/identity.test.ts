import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openState } from '../src/state/db.js';
import { buildIdentity, buildRegistration, anchorMessage, base58, type AgentIdentityInput } from '../src/agent/identity.js';
import { initIdentityStore, registerOnce, listAgents } from '../src/agent/identity-store.js';
import { canonicalJson } from '../src/benchmark/index.js';

const base = { topicId: '0.0.100', marketAddress: '0x' + '1'.repeat(40), seriesId: 'hedgent-ai-cost-v1' };
const hedger: AgentIdentityInput = { ...base, role: 'hedger', nativeId: 'hedera:testnet:0.0.555', accountId: '0.0.555' };
const maker: AgentIdentityInput = { ...base, role: 'maker', nativeId: 'eip155:296:0x' + '2'.repeat(40) };
const anchor = { topicId: '0.0.100', sequence: '7', transactionId: '0.0.1-1-1' };

test('base58 known vectors', () => {
  assert.equal(base58(new Uint8Array([0, 0, 1])), '112');
  assert.equal(base58(Buffer.from('hello world')), 'StV1DL6CwTryKyV');
});

test('identity is deterministic and role/account specific', () => {
  assert.equal(buildIdentity(hedger).uaid, buildIdentity({ ...hedger }).uaid);
  assert.notEqual(buildIdentity(hedger).uaid, buildIdentity(maker).uaid);
  assert.match(
    buildIdentity(hedger).uaid,
    /^uaid:aid:[1-9A-HJ-NP-Za-km-z]+;uid=0\.0\.555;registry=hedgent;proto=hedgent-v1;nativeId=hedera:testnet:0\.0\.555$/
  );
});

test('registration carries capabilities and anchor fits in 1024 bytes', () => {
  for (const input of [hedger, maker]) {
    const reg = buildRegistration(input);
    assert.ok(reg.guardrails.length > 0);
    assert.equal(reg.anchorTopicId, '0.0.100');
    assert.equal(reg.market.seriesId, 'hedgent-ai-cost-v1');
    assert.ok(Buffer.byteLength(canonicalJson(anchorMessage(reg))) <= 1024);
  }
});

test('registerOnce publishes exactly once per identity', async () => {
  const db = openState(':memory:');
  initIdentityStore(db);
  let calls = 0;
  const publish = async () => {
    calls++;
    return anchor;
  };
  const reg = buildRegistration(hedger);
  assert.equal((await registerOnce(db, reg, publish)).status, 'registered');
  assert.equal((await registerOnce(db, reg, publish)).status, 'already-registered');
  assert.equal((await registerOnce(db, buildRegistration(maker), publish)).status, 'registered');
  assert.equal(calls, 2);
  assert.equal(listAgents(db).length, 2);
});

test('failed publish is never retried automatically', async () => {
  const db = openState(':memory:');
  initIdentityStore(db);
  const reg = buildRegistration(hedger);
  await assert.rejects(
    registerOnce(db, reg, async () => {
      throw new Error('boom');
    })
  );
  let calls = 0;
  const r = await registerOnce(db, reg, async () => {
    calls++;
    return anchor;
  });
  assert.equal(r.status, 'ambiguous');
  assert.equal(calls, 0);
});
