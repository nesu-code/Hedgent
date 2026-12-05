import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, hashTypedData, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { initMarketStore, listMarkets, readMarket, registerMarket, type MarketRecord } from '../src/market/store.js';
import {
  HEDGENT_MARKET_ABI,
  HEDGENT_MARKET_V2_ABI,
  encodeFill,
  parseQuotes,
  verifyQuote,
  type OnchainMarketConfig,
  type SignedQuote,
} from '../src/chain/market.js';
import { signQuote } from '../src/market/quote.js';
import { readTrades } from '../src/market/trades.js';

const MARKET = '0x00000000000000000000000000000000000000a1' as Address;
const LONG = '0x00000000000000000000000000000000000000b1' as Address;
const SHORT = '0x00000000000000000000000000000000000000b2' as Address;
const COLLATERAL = '0x0000000000000000000000000000000000068cda' as Address;
const MAKER_KEY = `0x${'22'.repeat(32)}` as Hex;
const MAKER = privateKeyToAccount(MAKER_KEY).address;
const TAKER = '0x266516B3C34232081E22DF2De51e2d235598c9A7' as Address;
const ZERO = '0x0000000000000000000000000000000000000000' as Address;

const RECORD: MarketRecord = {
  address: MARKET, seriesId: 's', longToken: LONG, shortToken: SHORT, maker: MAKER, expiry: 2_000_000_000,
  settlementDeadline: 2_000_001_000, lowerE6: '1', upperE6: '2', createdAt: 1,
};

test('market store: version defaults to 1, v2 is recorded, old tables migrate additively', () => {
  const db = new DatabaseSync(':memory:');
  // A table as shipped before v2: no version column.
  db.exec(`CREATE TABLE markets (
    address TEXT PRIMARY KEY CHECK(address = lower(address)), series_id TEXT NOT NULL UNIQUE, long_token TEXT NOT NULL,
    short_token TEXT NOT NULL, maker TEXT NOT NULL, expiry INTEGER NOT NULL,
    settlement_deadline INTEGER NOT NULL CHECK(settlement_deadline > expiry), lower_e6 TEXT NOT NULL,
    upper_e6 TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT`);
  db.prepare(`INSERT INTO markets VALUES ('0x00000000000000000000000000000000000000c1','old',?,?,?,1,2,'1','2',1)`).run(LONG, SHORT, MAKER);
  initMarketStore(db);
  initMarketStore(db); // idempotent
  assert.equal(readMarket(db, '0x00000000000000000000000000000000000000c1')?.version, 1);
  registerMarket(db, RECORD);
  registerMarket(db, { ...RECORD, address: '0x00000000000000000000000000000000000000a2', seriesId: 's2', version: 2 });
  const byAddr = Object.fromEntries(listMarkets(db).map((m) => [m.address, m.version]));
  assert.equal(byAddr[MARKET], 1);
  assert.equal(byAddr['0x00000000000000000000000000000000000000a2'], 2);
});

test('signQuote v2 binds the maker and uses domain version 2', async () => {
  const q = await signQuote(MAKER_KEY, MARKET, { side: 'LONG', maxUnits: 5n, unitPriceMicros: 300_000n, validUntil: 9, nonce: 1n, taker: ZERO, maker: MAKER }, 2);
  assert.equal(q.maker, MAKER);
  const v1 = await signQuote(MAKER_KEY, MARKET, { side: 'LONG', maxUnits: 5n, unitPriceMicros: 300_000n, validUntil: 9, nonce: 1n, taker: ZERO }, 1);
  assert.equal('maker' in v1, false);
  assert.notEqual(q.signature, v1.signature);
});

test('parseQuotes: v2 requires the maker field, v1 rejects it', () => {
  const base = { side: 'LONG', maxUnits: '5', unitPriceMicros: '300000', validUntil: 9, nonce: '1', taker: TAKER, signature: `0x${'a'.repeat(130)}` };
  assert.throws(() => parseQuotes([base], 2));
  assert.throws(() => parseQuotes([{ ...base, maker: MAKER }], 1));
  assert.equal(parseQuotes([{ ...base, maker: MAKER }], 2)[0].maker, MAKER);
  assert.equal(parseQuotes([base], 1)[0].maker, undefined);
  assert.throws(() => parseQuotes([{ ...base, maker: 'nope' }], 2));
  // v2 nonces are per maker: the same number from two makers is fine, from one maker is not.
  const other = '0x00000000000000000000000000000000000000c3';
  assert.equal(parseQuotes([{ ...base, maker: MAKER }, { ...base, side: 'SHORT', maker: other }], 2).length, 2);
  assert.throws(() => parseQuotes([{ ...base, maker: MAKER }, { ...base, side: 'SHORT', maker: MAKER }], 2));
});

test('encodeFill carries the maker only for v2', () => {
  const quote: SignedQuote = { side: 'SHORT', maxUnits: 5n, unitPriceMicros: 300_000n, validUntil: 9, nonce: 1n, taker: ZERO, maker: MAKER, signature: `0x${'a'.repeat(130)}` };
  const v2 = decodeFunctionData({ abi: HEDGENT_MARKET_V2_ABI, data: encodeFill(2, quote, 2n, 600_000n) });
  assert.equal((v2.args![0] as { maker: string }).maker, MAKER);
  const v1 = decodeFunctionData({ abi: HEDGENT_MARKET_ABI, data: encodeFill(1, quote, 2n, 600_000n) });
  assert.equal('maker' in (v1.args![0] as object), false);
  assert.throws(() => encodeFill(2, { ...quote, maker: undefined }, 1n, 1n));
});

/** Chain stub: the digest is whatever the test says the contract returns. */
function fakeClient(opts: { digest: Hex; nonceUsed?: boolean; claims?: bigint; usedKey?: string }) {
  const calls: string[] = [];
  const client = {
    async readContract(req: { functionName: string; args?: readonly unknown[] }) {
      calls.push(`${req.functionName}:${(req.args ?? []).join(',')}`);
      switch (req.functionName) {
        case 'hashQuote': return opts.digest;
        case 'makerNonces': return opts.nonceUsed ?? false;
        case 'balanceOf':
        case 'allowance': return opts.claims ?? 10n;
        default: throw new Error(`unexpected ${req.functionName}`);
      }
    },
  };
  return { client: client as never, calls };
}

const CONFIG: OnchainMarketConfig = {
  collateral: COLLATERAL, maker: ZERO, publisher: ZERO, expiry: 2_000_000_000n, settlementDeadline: 2_000_001_000n,
  lowerE6: 1n, upperE6: 2n, claimsInitialized: true, longToken: LONG, shortToken: SHORT, settled: false, version: 2,
};

async function v2Quote(over: Partial<SignedQuote> = {}, key: Hex = MAKER_KEY) {
  const base = { side: 'LONG' as const, maxUnits: 5n, unitPriceMicros: 300_000n, validUntil: 1_999_999_999, nonce: 4n, taker: ZERO, maker: privateKeyToAccount(key).address, ...over };
  const signed = await signQuote(key, MARKET, base, 2);
  const digest = hashTypedData({
    domain: { name: 'HedgentMarket', version: '2', chainId: 296, verifyingContract: MARKET },
    types: { Quote: [
      { name: 'side', type: 'uint8' }, { name: 'maxUnits', type: 'uint256' }, { name: 'unitPriceMicros', type: 'uint256' },
      { name: 'validUntil', type: 'uint64' }, { name: 'nonce', type: 'uint256' }, { name: 'taker', type: 'address' }, { name: 'maker', type: 'address' },
    ] },
    primaryType: 'Quote',
    message: { side: 0, maxUnits: base.maxUnits, unitPriceMicros: base.unitPriceMicros, validUntil: BigInt(base.validUntil), nonce: base.nonce, taker: base.taker, maker: base.maker },
  });
  const quote: SignedQuote = { side: base.side, maxUnits: base.maxUnits, unitPriceMicros: base.unitPriceMicros, validUntil: base.validUntil, nonce: base.nonce, taker: base.taker, maker: base.maker, signature: signed.signature };
  return { quote, digest };
}

test('verifyQuote v2: wildcard taker accepted, signature recovers to the named maker, nonce read per maker', async () => {
  const { quote, digest } = await v2Quote();
  const { client, calls } = fakeClient({ digest });
  const verified = await verifyQuote(client, MARKET, CONFIG, quote, TAKER, 1_000);
  assert.equal(verified.makerClaims, 10n);
  assert.ok(calls.includes(`makerNonces:${MAKER},4`));
  assert.ok(calls.includes(`balanceOf:${MAKER}`));
});

test('verifyQuote v2: wrong signer, relabelled maker, taker mismatch, self-fill, used nonce all fail closed', async () => {
  const { quote, digest } = await v2Quote();
  const stub = (extra = {}) => fakeClient({ digest, ...extra }).client;
  const other = privateKeyToAccount(`0x${'33'.repeat(32)}`).address;
  await assert.rejects(verifyQuote(stub(), MARKET, CONFIG, { ...quote, maker: other }, TAKER, 1_000), /does not recover/);
  await assert.rejects(verifyQuote(stub(), MARKET, CONFIG, { ...quote, taker: other }, TAKER, 1_000), /not the configured hedger/);
  await assert.rejects(verifyQuote(stub(), MARKET, CONFIG, quote, MAKER, 1_000), /maker is the taker/);
  await assert.rejects(verifyQuote(stub({ nonceUsed: true }), MARKET, CONFIG, quote, TAKER, 1_000), /nonce already consumed/);
  await assert.rejects(verifyQuote(stub(), MARKET, CONFIG, { ...quote, maker: undefined }, TAKER, 1_000), /maker missing/);
  await assert.rejects(verifyQuote(stub(), MARKET, CONFIG, quote, TAKER, 1_999_999_999), /quote expired/);
  await assert.rejects(verifyQuote(stub(), MARKET, { ...CONFIG, settled: true }, quote, TAKER, 1_000), /settled/);
});

test('trades decode TradeFilled the same for v2 and expose the maker', async () => {
  const log = {
    timestamp: '1796496548.16',
    transaction_hash: `0x${'ab'.repeat(32)}`,
    topics: encodeEventTopics({ abi: HEDGENT_MARKET_V2_ABI, eventName: 'TradeFilled', args: { taker: TAKER, maker: MAKER, nonce: 7n } }),
    data: encodeAbiParameters([{ type: 'uint8' }, { type: 'uint256' }, { type: 'uint256' }], [1, 2n, 600_000n]),
  };
  const fetcher = (async () => new Response(JSON.stringify({ logs: [log], links: { next: null } }))) as typeof fetch;
  const [t] = await readTrades('0xm', fetcher);
  assert.equal(t.maker, MAKER);
  assert.equal(t.side, 'SHORT');
  assert.equal(t.unitPriceMicros, '300000');
});
