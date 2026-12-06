/**
 * Order book for HedgentMarketV2 markets. Any account that holds claims may
 * post a signed sell quote; takers buy from the best price. The server never
 * holds a maker key for third parties and never custodies anything: a quote is
 * only a signed offer, and the contract re-verifies signature, nonce, expiry
 * and inventory at fill time. The book is a convenience layer that filters
 * what is probably fillable.
 *
 *   POST /v1/book/:market   a maker submits { quote: { ..., maker, taker, signature } }
 *   GET  /v1/book/:market   live valid quotes per side by price, plus the house quote
 *
 * Fail closed: v2 markets only, open markets only, signature must recover to
 * the named maker (checked locally, low-s, before any rate limit or RPC), nonce
 * unused and inventory approved on chain, validity at most 10 minutes, per-maker
 * rate limit, and hard caps on stored quotes.
 */
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { recoverTypedDataAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { latestAnchoredSnapshot } from '../benchmark/store.js';
import { ZERO_ADDRESS, hasOrderBook } from '../chain/market.js';
import { EVM_ADDRESS_RE, INT64_MAX, isRecord } from '../lib/guards.js';
import { inWriteTransaction } from '../state/db.js';
import { askMicros, fairMicros, type ClaimSide } from './pricing.js';
import { QUOTE_TYPES_V2, quoteDomain, type SignedQuoteJson } from './quote.js';
import type { InventoryReader, QuoteConfig } from './quote-routes.js';
import { readMarket, type MarketRecord } from './store.js';

export interface BookConfig {
  /** Longest validity a posted quote may claim, in seconds. */
  maxTtlSeconds: number;
  maxPerMarket: number;
  maxPerMaker: number;
  perMinutePerMaker: number;
}

export const DEFAULT_BOOK_CONFIG: BookConfig = { maxTtlSeconds: 600, maxPerMarket: 40, maxPerMaker: 10, perMinutePerMaker: 20 };

export function resolveBookConfig(env: NodeJS.ProcessEnv): BookConfig {
  const int = (key: string, fallback: number, max: number) => {
    const raw = env[key]?.trim();
    if (!raw) return fallback;
    if (!/^[1-9]\d*$/.test(raw) || Number(raw) > max) throw new Error(`${key} must be a positive integer up to ${max}`);
    return Number(raw);
  };
  return {
    maxTtlSeconds: int('BOOK_MAX_TTL_SECONDS', DEFAULT_BOOK_CONFIG.maxTtlSeconds, 600),
    maxPerMarket: int('BOOK_MAX_PER_MARKET', DEFAULT_BOOK_CONFIG.maxPerMarket, 200),
    maxPerMaker: int('BOOK_MAX_PER_MAKER', DEFAULT_BOOK_CONFIG.maxPerMaker, 50),
    perMinutePerMaker: int('BOOK_RATE_PER_MINUTE', DEFAULT_BOOK_CONFIG.perMinutePerMaker, 600),
  };
}

/** Reads `makerNonces(maker, nonce)` on a v2 market. */
export type NonceReader = (market: Address, maker: Address, nonce: bigint) => Promise<boolean>;

export interface BookDeps {
  config: BookConfig;
  /** House quote settings: the book also lists the house ask when its key is configured. */
  house: QuoteConfig | null;
  readInventory: InventoryReader;
  readNonceUsed: NonceReader;
  clock?: () => number;
}

export interface BookQuote {
  market: string;
  maker: string;
  side: ClaimSide;
  maxUnits: bigint;
  unitPriceMicros: bigint;
  validUntil: number;
  nonce: bigint;
  taker: string;
  signature: Hex;
  createdAt: number;
}

export function initBookStore(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS book_quotes (
      market TEXT NOT NULL,
      maker TEXT NOT NULL,
      nonce TEXT NOT NULL,
      side TEXT NOT NULL CHECK(side IN ('LONG','SHORT')),
      max_units TEXT NOT NULL,
      unit_price_micros INTEGER NOT NULL CHECK(unit_price_micros BETWEEN 1 AND 1000000),
      valid_until INTEGER NOT NULL,
      taker TEXT NOT NULL,
      signature TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (market, maker, nonce)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS book_quotes_side_price ON book_quotes (market, side, unit_price_micros);
  `);
}

const INT_RE = /^(0|[1-9]\d{0,77})$/;
const SIG_RE = /^0x[0-9a-fA-F]{130}$/;
const UINT256_MAX = (1n << 256n) - 1n;
const SECP256K1_HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;

/** Strictly parse and shape-check the quote body; returns an error string on any deviation. */
export function parseBookQuote(body: unknown, market: string): Omit<BookQuote, 'createdAt'> | string {
  if (!isRecord(body)) return 'body must be a JSON object';
  const raw = isRecord(body.quote) ? body.quote : body;
  const { side, maxUnits, unitPriceMicros, validUntil, nonce, taker, maker, signature } = raw;
  if (side !== 'LONG' && side !== 'SHORT') return 'side must be LONG or SHORT';
  if (typeof maxUnits !== 'string' || !INT_RE.test(maxUnits)) return 'maxUnits must be an integer string';
  if (typeof unitPriceMicros !== 'string' || !INT_RE.test(unitPriceMicros)) return 'unitPriceMicros must be an integer string';
  if (typeof nonce !== 'string' || !INT_RE.test(nonce)) return 'nonce must be an integer string';
  if (typeof validUntil !== 'number' || !Number.isSafeInteger(validUntil)) return 'validUntil must be a unix-seconds integer';
  if (typeof maker !== 'string' || !EVM_ADDRESS_RE.test(maker)) return 'maker must be an EVM address';
  if (typeof taker !== 'string' || !EVM_ADDRESS_RE.test(taker)) return 'taker must be an EVM address (0x000...0 lets anyone fill)';
  if (typeof signature !== 'string' || !SIG_RE.test(signature)) return 'signature must be 65-byte hex';
  const units = BigInt(maxUnits);
  if (units < 1n || units > INT64_MAX) return 'maxUnits out of range';
  const price = BigInt(unitPriceMicros);
  if (price < 1n || price > 1_000_000n) return 'unitPriceMicros must be within 1..1000000';
  const n = BigInt(nonce);
  if (n > UINT256_MAX) return 'nonce out of uint256 range';
  const sig = signature.toLowerCase() as Hex;
  // The contract (OpenZeppelin ECDSA) rejects high-s and v outside 27/28; a quote it would reject is not listed.
  const v = sig.slice(130);
  if (v !== '1b' && v !== '1c') return 'signature v must be 27 or 28';
  if (BigInt(`0x${sig.slice(66, 130)}`) > SECP256K1_HALF_N) return 'signature must be low-s';
  if (maker.toLowerCase() === ZERO_ADDRESS) return 'maker must not be the zero address';
  if (taker.toLowerCase() === maker.toLowerCase()) return 'taker must not be the maker';
  if (maker.toLowerCase() === market.toLowerCase()) return 'maker must not be the market';
  return {
    market: market.toLowerCase(),
    maker: maker.toLowerCase(),
    side,
    maxUnits: units,
    unitPriceMicros: price,
    validUntil,
    nonce: n,
    taker: taker.toLowerCase(),
    signature: sig,
  };
}

/** Local EIP-712 recovery, identical to the contract's hashQuote + ECDSA.recover for v2. */
export async function recoverBookSigner(q: Omit<BookQuote, 'createdAt'>, version: 2 | 3 = 2): Promise<string | null> {
  try {
    const signer = await recoverTypedDataAddress({
      domain: quoteDomain(q.market as Address, version),
      types: QUOTE_TYPES_V2,
      primaryType: 'Quote',
      message: {
        side: q.side === 'LONG' ? 0 : 1,
        maxUnits: q.maxUnits,
        unitPriceMicros: q.unitPriceMicros,
        validUntil: BigInt(q.validUntil),
        nonce: q.nonce,
        taker: q.taker as Address,
        maker: q.maker as Address,
      },
      signature: q.signature,
    });
    return signer.toLowerCase();
  } catch {
    return null;
  }
}

function rateLimiter(perMinute: number) {
  const hits = new Map<string, number[]>();
  return (key: string, now: number): boolean => {
    if (hits.size > 2000) {
      for (const [k, v] of hits) if (v.every((t) => now - t >= 60)) hits.delete(k);
    }
    const recent = (hits.get(key) ?? []).filter((t) => now - t < 60);
    if (recent.length >= perMinute) return false;
    recent.push(now);
    hits.set(key, recent);
    return true;
  };
}

function toBookQuote(row: Record<string, unknown>): BookQuote {
  return {
    market: String(row.market),
    maker: String(row.maker),
    side: row.side as ClaimSide,
    maxUnits: BigInt(String(row.max_units)),
    unitPriceMicros: BigInt(String(row.unit_price_micros)),
    validUntil: Number(row.valid_until),
    nonce: BigInt(String(row.nonce)),
    taker: String(row.taker),
    signature: String(row.signature) as Hex,
    createdAt: Number(row.created_at),
  };
}

export function toSignedQuoteJson(q: BookQuote): SignedQuoteJson {
  return {
    side: q.side,
    maxUnits: q.maxUnits.toString(),
    unitPriceMicros: q.unitPriceMicros.toString(),
    validUntil: q.validUntil,
    nonce: q.nonce.toString(),
    taker: q.taker as Address,
    maker: q.maker as Address,
    signature: q.signature,
  };
}

/** Stored, unexpired quotes for one market, cheapest first; no chain reads. */
export function storedQuotes(db: DatabaseSync, market: string, now: number, side?: ClaimSide): BookQuote[] {
  const rows = side
    ? db.prepare('SELECT * FROM book_quotes WHERE market = ? AND side = ? AND valid_until > ? ORDER BY unit_price_micros ASC, created_at ASC, nonce ASC').all(market.toLowerCase(), side, now)
    : db.prepare('SELECT * FROM book_quotes WHERE market = ? AND valid_until > ? ORDER BY unit_price_micros ASC, created_at ASC, nonce ASC').all(market.toLowerCase(), now);
  return (rows as Record<string, unknown>[]).map(toBookQuote);
}

function dropQuote(db: DatabaseSync, q: BookQuote): void {
  db.prepare('DELETE FROM book_quotes WHERE market = ? AND maker = ? AND nonce = ?').run(q.market, q.maker, q.nonce.toString());
}

/** Max candidates verified on chain per taker request; bounds RPC cost. */
const MAX_VERIFY = 3;

export interface BookFill {
  quote: BookQuote;
  /** Claims the maker can deliver right now, capped at the quote size. */
  availableUnits: bigint;
}

/**
 * Cheapest posted quote that can fill `units` for `taker` right now: right side,
 * big enough, open to this taker (wildcard or bound to them), not their own, nonce
 * still unused and inventory approved on chain. Any chain error skips the candidate.
 */
export async function bestBookQuote(
  db: DatabaseSync,
  deps: Pick<BookDeps, 'readInventory' | 'readNonceUsed'>,
  market: MarketRecord,
  side: ClaimSide,
  units: bigint,
  taker: string,
  now: number,
): Promise<BookFill | null> {
  const t = taker.toLowerCase();
  const candidates = storedQuotes(db, market.address, now, side)
    .filter((q) => q.maxUnits >= units && q.maker !== t && (q.taker === ZERO_ADDRESS || q.taker === t))
    .slice(0, MAX_VERIFY);
  const claimToken = (side === 'LONG' ? market.longToken : market.shortToken) as Address;
  for (const q of candidates) {
    try {
      if (await deps.readNonceUsed(market.address as Address, q.maker as Address, q.nonce)) {
        dropQuote(db, q);
        continue;
      }
      const held = await deps.readInventory(claimToken, q.maker as Address, market.address as Address);
      if (held >= units) return { quote: q, availableUnits: held < q.maxUnits ? held : q.maxUnits };
    } catch {
      // unverifiable right now: never offered
    }
  }
  return null;
}

type Json = Record<string, unknown>;

export function registerBookRoutes(app: Hono, db: DatabaseSync, deps: BookDeps): void {
  const clock = deps.clock ?? (() => Math.floor(Date.now() / 1000));
  const { config } = deps;
  const allow = rateLimiter(config.perMinutePerMaker);
  const cache = new Map<string, { at: number; body: Json }>();
  const houseAddress = deps.house ? privateKeyAddress(deps.house) : null;

  app.post('/v1/book/:market', async (c) => {
    const address = c.req.param('market');
    if (!EVM_ADDRESS_RE.test(address)) return c.json({ error: 'invalid_market_address' }, 400);
    const market = readMarket(db, address);
    if (!market) return c.json({ error: 'market_not_found' }, 404);
    if (!hasOrderBook(market.version)) return c.json({ error: 'book_requires_v2_market' }, 409);

    const now = clock();
    if (now >= market.expiry) return c.json({ error: 'market_closed' }, 409);

    const parsed = parseBookQuote(await c.req.json().catch(() => null), market.address);
    if (typeof parsed === 'string') return c.json({ error: 'invalid_quote', detail: parsed }, 400);
    if (parsed.validUntil <= now) return c.json({ error: 'quote_expired' }, 400);
    if (parsed.validUntil > now + config.maxTtlSeconds) {
      return c.json({ error: 'validity_too_long', maxSeconds: config.maxTtlSeconds }, 400);
    }
    if (parsed.validUntil >= market.expiry) return c.json({ error: 'quote_outlives_market' }, 400);

    // Signature before rate limiting: only a real maker can spend a maker's budget.
    const signer = await recoverBookSigner(parsed, market.version === 3 ? 3 : 2);
    if (signer !== parsed.maker) return c.json({ error: 'signature_does_not_recover_to_maker' }, 400);
    if (!allow(parsed.maker, now)) return c.json({ error: 'rate_limited' }, 429);

    const claimToken = (parsed.side === 'LONG' ? market.longToken : market.shortToken) as Address;
    let used: boolean;
    let held: bigint;
    try {
      used = await deps.readNonceUsed(market.address as Address, parsed.maker as Address, parsed.nonce);
      held = await deps.readInventory(claimToken, parsed.maker as Address, market.address as Address);
    } catch {
      return c.json({ error: 'chain_unavailable' }, 502);
    }
    if (used) return c.json({ error: 'nonce_already_consumed' }, 409);
    if (held < parsed.maxUnits) {
      return c.json({ error: 'insufficient_maker_inventory', available: held.toString(), required: parsed.maxUnits.toString() }, 409);
    }

    // Synchronous from here: count, cap and insert cannot interleave with another post.
    const outcome = inWriteTransaction(db, () => {
      db.prepare('DELETE FROM book_quotes WHERE valid_until <= ?').run(now);
      const perMarket = Number((db.prepare('SELECT COUNT(*) AS n FROM book_quotes WHERE market = ?').get(parsed.market) as { n: number }).n);
      if (perMarket >= config.maxPerMarket) return 'book_full' as const;
      const perMaker = Number((db.prepare('SELECT COUNT(*) AS n FROM book_quotes WHERE market = ? AND maker = ?').get(parsed.market, parsed.maker) as { n: number }).n);
      if (perMaker >= config.maxPerMaker) return 'maker_quote_cap' as const;
      const res = db.prepare(
        `INSERT INTO book_quotes (market, maker, nonce, side, max_units, unit_price_micros, valid_until, taker, signature, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`
      ).run(parsed.market, parsed.maker, parsed.nonce.toString(), parsed.side, parsed.maxUnits.toString(), Number(parsed.unitPriceMicros), parsed.validUntil, parsed.taker, parsed.signature, now);
      return Number(res.changes) === 1 ? ('stored' as const) : ('duplicate' as const);
    });
    if (outcome === 'duplicate') return c.json({ error: 'quote_already_posted' }, 409);
    if (outcome !== 'stored') return c.json({ error: outcome }, 429);
    cache.delete(market.address);
    return c.json({ status: 'posted', market: market.address, maker: parsed.maker, side: parsed.side, nonce: parsed.nonce.toString(), validUntil: parsed.validUntil }, 201);
  });

  app.get('/v1/book/:market', async (c) => {
    const address = c.req.param('market');
    if (!EVM_ADDRESS_RE.test(address)) return c.json({ error: 'invalid_market_address' }, 400);
    const market = readMarket(db, address);
    if (!market) return c.json({ error: 'market_not_found' }, 404);
    if (!hasOrderBook(market.version)) return c.json({ error: 'book_requires_v2_market' }, 409);
    const now = clock();
    const hit = cache.get(market.address);
    if (hit && now - hit.at < 5) return c.json(hit.body);

    const open = now < market.expiry;
    const sides: Record<ClaimSide, Json[]> = { LONG: [], SHORT: [] };
    if (open) {
      const rows = storedQuotes(db, market.address, now).slice(0, config.maxPerMarket);
      const checked = await Promise.all(rows.map(async (q) => {
        try {
          if (await deps.readNonceUsed(market.address as Address, q.maker as Address, q.nonce)) {
            dropQuote(db, q);
            return null;
          }
          const token = (q.side === 'LONG' ? market.longToken : market.shortToken) as Address;
          const held = await deps.readInventory(token, q.maker as Address, market.address as Address);
          const available = held < q.maxUnits ? held : q.maxUnits;
          return available > 0n ? { q, available } : null;
        } catch {
          return null; // unverifiable: not listed
        }
      }));
      for (const entry of checked) {
        if (!entry) continue;
        sides[entry.q.side].push({
          ...toSignedQuoteJson(entry.q),
          source: 'book',
          availableUnits: entry.available.toString(),
        });
      }
    }

    let house: Json | null = null;
    const index = latestAnchoredSnapshot(db, market.seriesId);
    if (open && deps.house && houseAddress && market.maker === houseAddress && index) {
      const ask = (side: ClaimSide) => {
        const fair = fairMicros(side, BigInt(index.indexE6), BigInt(market.lowerE6), BigInt(market.upperE6));
        return { fairMicros: fair.toString(), unitPriceMicros: askMicros(fair, deps.house!.spreadBps).toString(), maxUnits: deps.house!.maxUnits.toString() };
      };
      // Indicative: the house signs per taker through POST /v1/quotes.
      house = { maker: houseAddress, indicative: true, LONG: ask('LONG'), SHORT: ask('SHORT') };
    }

    const body: Json = { market: market.address, version: market.version, ...(market.version === 3 ? { feeBps: market.feeBps ?? 0 } : {}), open, long: sides.LONG, short: sides.SHORT, house, asOf: now };
    cache.set(market.address, { at: now, body });
    return c.json(body);
  });
}

function privateKeyAddress(house: QuoteConfig): string {
  return privateKeyToAccount(house.makerKey).address.toLowerCase();
}
