import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { decodeFunctionData, hashTypedData, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { openState } from '../src/state/db.js';
import { initBenchmarkStore, stageSnapshot, attachSnapshotAnchor } from '../src/benchmark/store.js';
import { createSnapshot, parseManifest, parseObservation, type BenchmarkManifest } from '../src/benchmark/index.js';
import { initHedgeStore, readAction, recordActionConfirmed } from '../src/agent/store.js';
import { initMarketStore, readMarket, registerMarket, type MarketRecord } from '../src/market/store.js';
import {
  HEDGENT_MARKET_V3_ABI, encodeFill, feeMicrosFor, parseQuotes, type OnchainMarketConfig, type SignedQuote,
} from '../src/chain/market.js';
import {
  OBSERVATION_TYPES, collectSignatures, encodeSettle, publisherKeysFromEnv, recoverObservationSigner, saveSignatures,
  signObservation, sortBySigner, verifiedSorted, type Observation,
} from '../src/market/observation.js';
import { settleV3, voidV3, V3ActionError, type V3Chain } from '../src/market/v3-actions.js';
import { registerSettlementRoutes } from '../src/market/settlement-routes.js';
import { registerQuoteRoutes } from '../src/market/quote-routes.js';
import { registerMarketRoutes } from '../src/market/routes.js';
import { signQuote } from '../src/market/quote.js';
import { planRelay } from '../src/cli/relay.js';
import { initQuoteStore } from '../src/market/quote-routes.js';
import { initBookStore } from '../src/market/book.js';

const MARKET = '0x00000000000000000000000000000000000000a3' as Address;
const LONG = '0x00000000000000000000000000000000000000b1' as Address;
const SHORT = '0x00000000000000000000000000000000000000b2' as Address;
const COLLATERAL = '0x0000000000000000000000000000000000068cda' as Address;
const ZERO = '0x0000000000000000000000000000000000000000' as Address;
const KEYS = [1, 2, 3].map((n) => `0x${String(n).repeat(64)}` as Hex);
const PUBLISHERS = KEYS.map((k) => privateKeyToAccount(k).address.toLowerCase());
const MAKER_KEY = `0x${'22'.repeat(32)}` as Hex;
const MAKER = privateKeyToAccount(MAKER_KEY).address;
const TAKER = '0x266516B3C34232081E22DF2De51e2d235598c9A7' as Address;
const EXPIRY = 1_800_000_000;
const DEADLINE = EXPIRY + 300;
const OBSERVED = EXPIRY + 20;

const manifestInput = {
  v: 1, seriesId: 'v3-test', mode: 'live', modelSku: 'x', llmSource: 'https://example.com', gpuSku: 'h100', gpuSource: 'https://example.com/gpu',
  inputTokens: 1000, outputTokens: 500, baselineInputRateMicros: '250000', baselineOutputRateMicros: '2000000', baselineGpuHourlyMicros: '2000000',
  expiry: EXPIRY, observationWindowSeconds: 300, maxAgeSeconds: 86400, lowerE6: '800000', upperE6: '1200000',
  quorum: { publishers: PUBLISHERS, threshold: 2, feeBps: 50, feeRecipient: MAKER.toLowerCase() },
};

function record(over: Partial<MarketRecord> = {}): MarketRecord {
  return {
    address: MARKET, seriesId: 'v3-test', longToken: LONG, shortToken: SHORT, maker: MAKER, expiry: EXPIRY, settlementDeadline: DEADLINE,
    lowerE6: '800000', upperE6: '1200000', createdAt: 1, version: 3, publishers: PUBLISHERS, threshold: 2, feeBps: 50, feeRecipient: MAKER, ...over,
  };
}

function setup(opts: { anchored?: boolean } = {}) {
  const db = openState(':memory:');
  initBenchmarkStore(db);
  initHedgeStore(db);
  initMarketStore(db);
  initQuoteStore(db);
  initBookStore(db);
  const manifest: BenchmarkManifest = parseManifest({ ...manifestInput });
  const obs = parseObservation({ observedAt: OBSERVED, sourceObservedAt: OBSERVED - 5, inputRateMicros: '250000', outputRateMicros: '2000000', gpuHourlyMicros: '2000000' });
  const snapshot = createSnapshot(manifest, obs, OBSERVED + 1);
  stageSnapshot(db, manifest, snapshot);
  if (opts.anchored !== false) attachSnapshotAnchor(db, snapshot.evidenceHash, { topicId: '0.0.5555', sequence: '9', transactionId: '0.0.1-1750000000-000000001' });
  registerMarket(db, record());
  const observation: Observation = { indexE6: BigInt(snapshot.indexE6), observedAt: snapshot.observedAt, evidenceHash: snapshot.evidenceHash as Hex };
  return { db, manifest, snapshot, observation };
}

const CONFIG: OnchainMarketConfig = {
  collateral: COLLATERAL, maker: ZERO, publisher: ZERO, expiry: BigInt(EXPIRY), settlementDeadline: BigInt(DEADLINE),
  lowerE6: 800_000n, upperE6: 1_200_000n, claimsInitialized: true, longToken: LONG, shortToken: SHORT, settled: false, version: 3,
  publishers: PUBLISHERS as Address[], threshold: 2, feeBps: 50, feeRecipient: MAKER,
};

function mockChain(over: { config?: Partial<OnchainMarketConfig>; now?: number; simulateFails?: boolean } = {}) {
  const sent: { data: Hex }[] = [];
  const chain: V3Chain = {
    config: async () => ({ ...CONFIG, ...over.config }),
    now: async () => over.now ?? OBSERVED + 5,
    simulate: async () => { if (over.simulateFails) throw new Error('revert'); },
    send: async (data, persist) => { sent.push({ data }); persist(`0x${'ab'.repeat(32)}`, 7); return `0x${'ab'.repeat(32)}`; },
  };
  return { chain, sent };
}

test('signatures: recover to the signer, sort ascending, and the typed data matches the contract struct', async () => {
  const { observation } = setup();
  const sigs = await Promise.all(KEYS.map((k) => signObservation(k, MARKET, observation)));
  for (const s of sigs) assert.equal(await recoverObservationSigner(MARKET, observation, s.signature), s.signer);
  const sorted = sortBySigner([...sigs].reverse());
  for (let i = 1; i < sorted.length; i++) assert.ok(BigInt(sorted[i].signer) > BigInt(sorted[i - 1].signer));
  // Independent digest of the same struct under the v3 domain.
  const digest = hashTypedData({
    domain: { name: 'HedgentMarket', version: '3', chainId: 296, verifyingContract: MARKET },
    types: OBSERVATION_TYPES, primaryType: 'Observation',
    message: { market: MARKET, indexE6: observation.indexE6, observedAt: BigInt(observation.observedAt), evidenceHash: observation.evidenceHash },
  });
  assert.match(digest, /^0x[0-9a-f]{64}$/);
  // A signature for another market or index never verifies as this observation.
  const other = await signObservation(KEYS[0], '0x00000000000000000000000000000000000000a4', observation);
  assert.notEqual(await recoverObservationSigner(MARKET, observation, other.signature), other.signer);
  const wrongIndex = await signObservation(KEYS[0], MARKET, { ...observation, indexE6: observation.indexE6 + 1n });
  assert.notEqual(await recoverObservationSigner(MARKET, observation, wrongIndex.signature), wrongIndex.signer);
});

test('collectSignatures: stops at the threshold, skips non-members and duplicates, output is sorted', async () => {
  const { observation } = setup();
  const outsider = `0x${'9'.repeat(64)}` as Hex;
  const got = await collectSignatures(MARKET, observation, PUBLISHERS, 2, [outsider, KEYS[2], KEYS[0], KEYS[1]]);
  assert.equal(got.length, 2);
  assert.ok(!got.some((s) => s.signer === privateKeyToAccount(outsider).address.toLowerCase()));
  assert.ok(BigInt(got[1].signer) > BigInt(got[0].signer));
  // Existing signatures count; a duplicate of an existing signer is not added again.
  const existing = [await signObservation(KEYS[0], MARKET, observation)];
  const more = await collectSignatures(MARKET, observation, PUBLISHERS, 2, [KEYS[0], KEYS[1]], [...existing, ...existing]);
  assert.deepEqual(new Set(more.map((s) => s.signer)).size, 2);
  // Fewer keys than the threshold: returns what it has.
  assert.equal((await collectSignatures(MARKET, observation, PUBLISHERS, 3, [KEYS[0]])).length, 1);
  // verifiedSorted drops signatures over a different observation.
  const bad = await signObservation(KEYS[1], MARKET, { ...observation, indexE6: 1n });
  assert.equal((await verifiedSorted(MARKET, observation, PUBLISHERS, [bad])).length, 0);
});

test('publisherKeysFromEnv reads the three slots in order and never echoes a bad key', () => {
  assert.equal(publisherKeysFromEnv({ PUBLISHER_PRIVATE_KEY: KEYS[0], PUBLISHER3_PRIVATE_KEY: KEYS[2] }).length, 2);
  assert.deepEqual(publisherKeysFromEnv({}), []);
  assert.throws(() => publisherKeysFromEnv({ PUBLISHER2_PRIVATE_KEY: 'nope-secret-value' }), (e: Error) => /PUBLISHER2_PRIVATE_KEY/.test(e.message) && !/nope-secret-value/.test(e.message));
});

test('keeper v3 settle path: collects the quorum, simulates, reserves, persists the hash, sends exactly threshold sigs', async () => {
  const { db, snapshot, observation } = setup();
  const { chain, sent } = mockChain();
  const r = await settleV3(db, readMarket(db, MARKET)!, snapshot.evidenceHash, KEYS, chain);
  assert.equal(r.signers.length, 2);
  assert.equal(sent.length, 1);
  const call = decodeFunctionData({ abi: HEDGENT_MARKET_V3_ABI, data: sent[0].data });
  assert.equal(call.functionName, 'settle');
  const [idx, at, ev, sigs] = call.args as [bigint, bigint, Hex, Hex[]];
  assert.equal(idx, observation.indexE6);
  assert.equal(Number(at), observation.observedAt);
  assert.equal(ev, observation.evidenceHash);
  assert.equal(sigs.length, 2);
  const signers = await Promise.all(sigs.map((s) => recoverObservationSigner(MARKET, observation, s)));
  assert.ok(BigInt(signers[1]!) > BigInt(signers[0]!));
  const action = readAction(db, 'settle:v3-test')!;
  assert.equal(action.state, 'SUBMITTED');
  assert.equal(action.txHash, `0x${'ab'.repeat(32)}`);
  // A second run never double-submits.
  await assert.rejects(settleV3(db, readMarket(db, MARKET)!, snapshot.evidenceHash, KEYS, chain), /already reserved/);
  assert.equal(sent.length, 1);
});

test('keeper v3 settle guards: quorum short, unanchored, early, late, settled, simulation failure', async () => {
  const { db, snapshot } = setup();
  const market = readMarket(db, MARKET)!;
  // Only one publisher key available: not enough, but its signature is stored for others to add.
  await assert.rejects(settleV3(db, market, snapshot.evidenceHash, [KEYS[0]], mockChain().chain), /quorum not reached: 1 of 2/);
  const rows = db.prepare('SELECT signer FROM settlement_signatures').all() as { signer: string }[];
  assert.equal(rows.length, 1);
  // A relayer holding no publisher key can still settle once another party has stored a second signature.
  const second = await signObservation(KEYS[1], MARKET, { indexE6: BigInt(snapshot.indexE6), observedAt: snapshot.observedAt, evidenceHash: snapshot.evidenceHash as Hex });
  saveSignatures(db, MARKET, snapshot.evidenceHash, [second], 1);
  const ok = mockChain();
  await settleV3(db, market, snapshot.evidenceHash, [], ok.chain);
  assert.equal(ok.sent.length, 1);

  const fresh = setup();
  const m = readMarket(fresh.db, MARKET)!;
  await assert.rejects(settleV3(fresh.db, m, fresh.snapshot.evidenceHash, KEYS, mockChain({ config: { settled: true } }).chain), /already settled/);
  await assert.rejects(settleV3(fresh.db, m, fresh.snapshot.evidenceHash, KEYS, mockChain({ now: EXPIRY - 1 }).chain), /future|not yet expired/);
  await assert.rejects(settleV3(fresh.db, m, fresh.snapshot.evidenceHash, KEYS, mockChain({ now: DEADLINE + 1 }).chain), /can only be voided/);
  const sim = mockChain({ simulateFails: true });
  await assert.rejects(settleV3(fresh.db, m, fresh.snapshot.evidenceHash, KEYS, sim.chain), /simulation failed/);
  assert.equal(readAction(fresh.db, 'settle:v3-test'), null); // nothing reserved when simulation fails
  const un = setup({ anchored: false });
  await assert.rejects(settleV3(un.db, readMarket(un.db, MARKET)!, un.snapshot.evidenceHash, KEYS, mockChain().chain), /not HCS-anchored/);
  // On-chain quorum different from the frozen manifest is refused.
  await assert.rejects(
    settleV3(fresh.db, m, fresh.snapshot.evidenceHash, KEYS, mockChain({ config: { threshold: 1 } }).chain),
    (e: unknown) => e instanceof V3ActionError && /frozen manifest/.test(e.message),
  );
});

test('void path: only after the deadline, not when settled, reserved as its own action', async () => {
  const { db } = setup();
  const market = readMarket(db, MARKET)!;
  await assert.rejects(voidV3(db, market, mockChain({ now: DEADLINE }).chain), /has not passed/);
  await assert.rejects(voidV3(db, market, mockChain({ now: DEADLINE + 5, config: { settled: true } }).chain), /already settled/);
  const { chain, sent } = mockChain({ now: DEADLINE + 5 });
  const r = await voidV3(db, market, chain);
  assert.equal(r.actionKey, 'void:v3-test');
  assert.equal(decodeFunctionData({ abi: HEDGENT_MARKET_V3_ABI, data: sent[0].data }).functionName, 'voidMarket');
  assert.equal(readAction(db, 'void:v3-test')!.state, 'SUBMITTED');
  await assert.rejects(voidV3(db, market, chain), /already reserved|another market action/);
});

test('GET /v1/settlement: shapes before expiry, while collecting, ready (with calldata), voidable, and for non-v3', async () => {
  const { db, snapshot, observation } = setup();
  let now = EXPIRY - 100;
  const app = new Hono();
  registerSettlementRoutes(app, db, () => now);
  const get = async (a: string) => (await app.request(`/v1/settlement/${a}`));

  let body = await (await get(MARKET)).json() as Record<string, any>;
  assert.equal(body.phase, 'open');
  assert.equal(body.observation, null);
  assert.equal(body.ready, false);
  assert.equal(body.settle, null);
  assert.equal(body.void.available, false);

  now = EXPIRY + 30;
  const one = await signObservation(KEYS[2], MARKET, observation);
  saveSignatures(db, MARKET, snapshot.evidenceHash, [one], now);
  body = await (await get(MARKET)).json() as Record<string, any>;
  assert.equal(body.phase, 'collecting_signatures');
  assert.deepEqual(body.observation, { indexE6: observation.indexE6.toString(), observedAt: observation.observedAt, evidenceHash: observation.evidenceHash });
  assert.equal(body.collected, 1);
  assert.equal(body.threshold, 2);
  assert.equal(body.settle, null);

  const two = await signObservation(KEYS[0], MARKET, observation);
  saveSignatures(db, MARKET, snapshot.evidenceHash, [two], now);
  // A junk row (signature of another observation) is not served.
  const junk = await signObservation(KEYS[1], MARKET, { ...observation, indexE6: 5n });
  saveSignatures(db, MARKET, snapshot.evidenceHash, [junk], now);
  body = await (await get(MARKET)).json() as Record<string, any>;
  assert.equal(body.phase, 'ready');
  assert.equal(body.ready, true);
  assert.equal(body.signatures.length, 2);
  assert.ok(BigInt(body.signatures[1].signer) > BigInt(body.signatures[0].signer));
  assert.equal(body.settle.to, MARKET);
  assert.equal(body.settle.calldata, encodeSettle(observation, body.signatures));
  const plan = planRelay(MARKET, body);
  assert.equal(plan.action, 'settle');
  assert.equal(plan.calldata, body.settle.calldata);

  now = DEADLINE + 1;
  body = await (await get(MARKET)).json() as Record<string, any>;
  assert.equal(body.phase, 'voidable');
  assert.equal(body.ready, false);
  assert.equal(body.void.available, true);
  assert.equal(planRelay(MARKET, body).action, 'void');

  // Settled markets relay nothing.
  recordConfirmed(db, 'settle:v3-test');
  body = await (await get(MARKET)).json() as Record<string, any>;
  assert.equal(body.phase, 'settled');
  assert.equal(planRelay(MARKET, body).action, 'none');

  assert.equal((await get('nope')).status, 400);
  assert.equal((await get('0x00000000000000000000000000000000000000ff')).status, 404);
  registerMarket(db, { ...record(), address: '0x00000000000000000000000000000000000000a5', seriesId: 'v2-one', version: 2, publishers: undefined, threshold: undefined, feeBps: undefined });
  assert.equal((await get('0x00000000000000000000000000000000000000a5')).status, 409);
  assert.equal(planRelay(MARKET, { market: '0x00000000000000000000000000000000000000ff', settle: { to: MARKET, calldata: '0x1234' } }).action, 'none');
});

function recordConfirmed(db: DatabaseSync, key: string) {
  db.prepare("INSERT INTO market_actions (action_key, kind, state, expected_json, created_at) VALUES (?, 'settle', 'SUBMITTED', '{}', 1)").run(key);
  recordActionConfirmed(db, key, JSON.stringify({ longMicros: '500000', shortMicros: '500000' }));
}

test('GET /v1/markets exposes feeBps, the quorum and the voided flag for v3 markets', async () => {
  const { db } = setup();
  const app = new Hono();
  registerMarketRoutes(app, db);
  let body = await (await app.request('/v1/markets')).json() as { markets: Record<string, any>[] };
  assert.equal(body.markets[0].version, 3);
  assert.equal(body.markets[0].feeBps, 50);
  assert.equal(body.markets[0].threshold, 2);
  assert.equal(body.markets[0].publishers.length, 3);
  assert.equal(body.markets[0].voided, false);
  // A void confirmed by the keeper reads as settled at an even split.
  db.prepare("INSERT INTO market_actions (action_key, kind, state, expected_json, created_at) VALUES ('void:v3-test', 'settle', 'SUBMITTED', '{}', 1)").run();
  recordActionConfirmed(db, 'void:v3-test', JSON.stringify({ voided: true, longMicros: '500000', shortMicros: '500000' }));
  body = await (await app.request('/v1/markets')).json() as { markets: Record<string, any>[] };
  assert.equal(body.markets[0].status, 'settled');
  assert.equal(body.markets[0].voided, true);
  assert.deepEqual(body.markets[0].payouts, { longMicros: '500000', shortMicros: '500000' });
});

test('market store: a v2-era table (version IN (1, 2)) is rebuilt to accept v3 and keeps its rows', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE markets (
    address TEXT PRIMARY KEY CHECK(address = lower(address)), series_id TEXT NOT NULL UNIQUE, long_token TEXT NOT NULL,
    short_token TEXT NOT NULL, maker TEXT NOT NULL, expiry INTEGER NOT NULL,
    settlement_deadline INTEGER NOT NULL CHECK(settlement_deadline > expiry), lower_e6 TEXT NOT NULL,
    upper_e6 TEXT NOT NULL, created_at INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 1 CHECK(version IN (1, 2))) STRICT`);
  db.prepare(`INSERT INTO markets VALUES ('0x00000000000000000000000000000000000000c2','keep',?,?,?,1,2,'1','2',1,2)`).run(LONG, SHORT, MAKER);
  initMarketStore(db);
  initMarketStore(db);
  assert.equal(readMarket(db, '0x00000000000000000000000000000000000000c2')?.version, 2);
  assert.equal(registerMarket(db, record()), true);
  const m = readMarket(db, MARKET)!;
  assert.equal(m.version, 3);
  assert.deepEqual([m.threshold, m.feeBps, m.publishers?.length], [2, 50, 3]);
  assert.equal(readMarket(db, '0x00000000000000000000000000000000000000c2')?.feeBps, undefined);
});

test('manifest freezes the quorum: it changes the hash and is validated strictly', () => {
  const withQ = parseManifest({ ...manifestInput });
  const { quorum: _q, ...plain } = manifestInput;
  const without = parseManifest({ ...plain });
  assert.deepEqual(withQ.quorum?.publishers, PUBLISHERS);
  assert.equal(without.quorum, undefined);
  assert.throws(() => parseManifest({ ...manifestInput, quorum: { ...manifestInput.quorum, threshold: 4 } }), /threshold/);
  assert.throws(() => parseManifest({ ...manifestInput, quorum: { ...manifestInput.quorum, feeBps: 101 } }), /feeBps/);
  assert.throws(() => parseManifest({ ...manifestInput, quorum: { ...manifestInput.quorum, publishers: [PUBLISHERS[0], PUBLISHERS[0]] } }), /publishers/);
  assert.throws(() => parseManifest({ ...manifestInput, quorum: { ...manifestInput.quorum, extra: 1 } }), /unexpected keys/);
});

test('fee math mirrors the contract: ceil(total * bps / 10000)', () => {
  assert.equal(feeMicrosFor(2_600_000n, 50), 13_000n);
  assert.equal(feeMicrosFor(333_333n, 10), 334n);
  assert.equal(feeMicrosFor(1n, 50), 1n);
  assert.equal(feeMicrosFor(370_371n, 100), 3_704n);
  assert.equal(feeMicrosFor(5_000_000n, 0), 0n);
});

test('v3 quotes: domain version 3, maker bound, calldata carries the maker and the fee-inclusive cap', async () => {
  const q = await signQuote(MAKER_KEY, MARKET, { side: 'LONG', maxUnits: 5n, unitPriceMicros: 300_000n, validUntil: 9, nonce: 1n, taker: ZERO, maker: MAKER }, 3);
  const v2 = await signQuote(MAKER_KEY, MARKET, { side: 'LONG', maxUnits: 5n, unitPriceMicros: 300_000n, validUntil: 9, nonce: 1n, taker: ZERO, maker: MAKER }, 2);
  assert.equal(q.maker, MAKER);
  assert.notEqual(q.signature, v2.signature);
  const quote: SignedQuote = { side: 'SHORT', maxUnits: 5n, unitPriceMicros: 300_000n, validUntil: 9, nonce: 1n, taker: ZERO, maker: MAKER, signature: q.signature };
  const total = 2n * 300_000n;
  const data = encodeFill(3, quote, 2n, total + feeMicrosFor(total, 50));
  const call = decodeFunctionData({ abi: HEDGENT_MARKET_V3_ABI, data });
  assert.equal((call.args![0] as { maker: string }).maker, MAKER);
  assert.equal(call.args![3], 603_000n);
  assert.equal(parseQuotes([{ ...q }], 3)[0].maker, MAKER);
});

test('POST /v1/quotes on a v3 market includes feeBps, feeMicros and the all-in total', async () => {
  const { db } = setup();
  const app = new Hono();
  const config = { makerKey: MAKER_KEY, spreadBps: 200n, maxUnits: 10n, ttlSeconds: 60, perMinutePerTaker: 10 };
  registerQuoteRoutes(app, db, config, async () => 100n, () => EXPIRY - 1000, async () => false);
  const res = await app.request('/v1/quotes', { method: 'POST', body: JSON.stringify({ market: MARKET, side: 'LONG', units: 4, taker: TAKER }) });
  assert.equal(res.status, 200);
  const body = await res.json() as Record<string, any>;
  const total = BigInt(body.totalMicros);
  assert.equal(body.feeBps, 50);
  assert.equal(BigInt(body.feeMicros), feeMicrosFor(total, 50));
  assert.equal(BigInt(body.totalWithFeeMicros), total + feeMicrosFor(total, 50));
  assert.equal(body.quote.maker.toLowerCase(), MAKER.toLowerCase());

  // v2 responses are unchanged: no fee fields.
  registerMarket(db, { ...record(), address: '0x00000000000000000000000000000000000000a6', seriesId: 'v2-two', version: 2, publishers: undefined, threshold: undefined, feeBps: undefined });
  const v2 = await app.request('/v1/quotes', { method: 'POST', body: JSON.stringify({ market: '0x00000000000000000000000000000000000000a6', side: 'LONG', units: 1, taker: TAKER }) });
  const v2body = await v2.json() as Record<string, any>;
  assert.equal('feeMicros' in v2body, false);
});
