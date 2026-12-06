/**
 * POST /v1/quotes — the maker agent prices and signs a quote bound to the
 * caller's own address. The caller fills it from their wallet; the server
 * never holds a participant key and never submits the fill.
 *
 * On a v2/v3 market the best price wins across the house quote and the order book
 * (market/book.ts); the response names the quote's own `maker`, and the fill
 * pays that maker. v1 markets only ever have the house quote.
 *
 * Guards: open markets only, anchored index required, per-taker rate limit,
 * unit cap, current maker inventory, short validity.
 */
import { randomBytes } from 'node:crypto';
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { latestAnchoredSnapshot } from '../benchmark/store.js';
import { EVM_ADDRESS_RE, isRecord } from '../lib/guards.js';
import { askMicros, fairMicros, type ClaimSide } from './pricing.js';
import { signQuote, type SignedQuoteJson } from './quote.js';
import { bestBookQuote, toSignedQuoteJson, type NonceReader } from './book.js';
import { feeMicrosFor, hasOrderBook } from '../chain/market.js';
import { readMarket } from './store.js';

export interface QuoteConfig {
  makerKey: Hex;
  spreadBps: bigint;
  maxUnits: bigint;
  ttlSeconds: number;
  perMinutePerTaker: number;
}

/** Units the maker can deliver right now: held claims capped by the vault allowance. */
export type InventoryReader = (claimToken: Address, maker: Address, market: Address) => Promise<bigint>;

const DEFAULT_PER_MINUTE = 10;
const PRIVATE_KEY_RE = /^0x[0-9a-f]{64}$/;

/** Disabled (null) unless MAKER_PRIVATE_KEY is set; numeric knobs have safe defaults. */
export function resolveQuoteConfig(env: NodeJS.ProcessEnv): QuoteConfig | null {
  const makerKey = env.MAKER_PRIVATE_KEY?.trim();
  if (!makerKey) return null;
  if (!PRIVATE_KEY_RE.test(makerKey)) throw new Error('MAKER_PRIVATE_KEY must be raw lowercase 0x + 64 hex');
  const int = (key: string, fallback: number) => {
    const raw = env[key]?.trim();
    if (!raw) return fallback;
    if (!/^\d+$/.test(raw)) throw new Error(`${key} must be a non-negative integer`);
    return Number(raw);
  };
  return {
    makerKey: makerKey as Hex,
    spreadBps: BigInt(int('QUOTE_SPREAD_BPS', 200)),
    maxUnits: BigInt(int('QUOTE_MAX_UNITS', 10)),
    ttlSeconds: int('QUOTE_TTL_SECONDS', 60),
    perMinutePerTaker: int('QUOTE_RATE_PER_MINUTE', 10),
  };
}

export function initQuoteStore(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS quotes (
      nonce TEXT PRIMARY KEY,
      market TEXT NOT NULL,
      side TEXT NOT NULL CHECK(side IN ('LONG','SHORT')),
      units TEXT NOT NULL,
      unit_price_micros TEXT NOT NULL,
      fair_micros TEXT NOT NULL,
      taker TEXT NOT NULL,
      valid_until INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    ) STRICT;
  `);
}

function rateLimiter(perMinute: number) {
  const hits = new Map<string, number[]>();
  return (key: string, now: number): boolean => {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < 60);
    if (recent.length >= perMinute) return false;
    recent.push(now);
    hits.set(key, recent);
    return true;
  };
}

type QuoteRequest = { market: Address; side: ClaimSide; units: bigint; taker: Address };

function parseRequest(body: unknown): QuoteRequest | string {
  if (!isRecord(body)) return 'body must be a JSON object';
  const { market, side, units, taker } = body;
  if (typeof market !== 'string' || !EVM_ADDRESS_RE.test(market)) return 'market must be an EVM address';
  if (side !== 'LONG' && side !== 'SHORT') return 'side must be LONG or SHORT';
  if (typeof taker !== 'string' || !EVM_ADDRESS_RE.test(taker)) return 'taker must be an EVM address';
  const rawUnits = typeof units === 'number' ? String(units) : units;
  if (typeof rawUnits !== 'string' || !/^[1-9]\d{0,9}$/.test(rawUnits)) return 'units must be a positive integer';
  return { market: market as Address, side, units: BigInt(rawUnits), taker: taker as Address };
}

type QuoteOutcome = { status: number; body: Record<string, unknown> };
type HouseQuote = { quote: SignedQuoteJson; fair: bigint; unitPriceMicros: bigint; index: { indexE6: string; evidenceHash: string } };

export function registerQuoteRoutes(
  app: Hono,
  db: DatabaseSync,
  config: QuoteConfig | null,
  readInventory: InventoryReader,
  clock: () => number = () => Math.floor(Date.now() / 1000),
  /** Enables book quotes on v2 markets; without it only the house quotes. */
  readNonceUsed?: NonceReader,
): void {
  const allow = rateLimiter(config?.perMinutePerTaker ?? DEFAULT_PER_MINUTE);
  const makerAddress = config ? privateKeyToAccount(config.makerKey).address.toLowerCase() : null;

  app.post('/v1/quotes', async (c) => {
    const body = await c.req.json().catch(() => null);
    const req = parseRequest(body);
    if (!config || !makerAddress) {
      // The house is off. A v2 market can still be served from the book; anything else is disabled.
      const known = typeof req === 'string' ? null : readMarket(db, req.market);
      if (!known || !hasOrderBook(known.version) || !readNonceUsed) return c.json({ error: 'quotes_disabled' }, 503);
    }
    if (typeof req === 'string') return c.json({ error: 'invalid_request', detail: req }, 400);

    const now = clock();
    if (!allow(req.taker.toLowerCase(), now)) return c.json({ error: 'rate_limited' }, 429);

    const market = readMarket(db, req.market);
    if (!market) return c.json({ error: 'market_not_found' }, 404);
    const v2 = hasOrderBook(market.version);
    // v3 only: the taker pays this on top of the quoted price (ceil(total * feeBps / 10000)); zero elsewhere.
    const feeFor = (total: bigint) => (market.feeBps ? feeMicrosFor(total, market.feeBps) : 0n);
    const feeFields = (total: bigint) => market.version === 3
      ? { feeBps: market.feeBps ?? 0, feeMicros: feeFor(total).toString(), totalWithFeeMicros: (total + feeFor(total)).toString() }
      : {};

    // The house quote (v1: the only quote). On a v2 market a house failure only matters if the book has nothing.
    const house = async (): Promise<HouseQuote | QuoteOutcome> => {
      if (!config || !makerAddress) return { status: 503, body: { error: 'quotes_disabled' } };
      if (market.maker !== makerAddress) return { status: 409, body: { error: 'market_not_quoted_by_this_maker' } };
      const validUntil = Math.min(now + config.ttlSeconds, market.expiry - 1);
      if (validUntil <= now) return { status: 409, body: { error: 'market_closed' } };
      if (req.units > config.maxUnits) return { status: 400, body: { error: 'units_over_cap', maxUnits: config.maxUnits.toString() } };

      const index = latestAnchoredSnapshot(db, market.seriesId);
      if (!index) return { status: 409, body: { error: 'no_anchored_index' } };

      const claimToken = (req.side === 'LONG' ? market.longToken : market.shortToken) as Address;
      const inventory = await readInventory(claimToken, market.maker as Address, market.address as Address);
      if (inventory < req.units) return { status: 409, body: { error: 'insufficient_maker_inventory', available: inventory.toString() } };

      const fair = fairMicros(req.side, BigInt(index.indexE6), BigInt(market.lowerE6), BigInt(market.upperE6));
      const unitPriceMicros = askMicros(fair, config.spreadBps);
      const nonce = BigInt(`0x${randomBytes(8).toString('hex')}`);
      const quote = await signQuote(config.makerKey, market.address as Address, {
        side: req.side, maxUnits: req.units, unitPriceMicros, validUntil, nonce, taker: req.taker,
        ...(v2 ? { maker: makerAddress as Address } : {}),
      }, market.version ?? 1);

      db.prepare(
        `INSERT INTO quotes (nonce, market, side, units, unit_price_micros, fair_micros, taker, valid_until, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(quote.nonce, market.address, req.side, quote.maxUnits, quote.unitPriceMicros, fair.toString(), req.taker.toLowerCase(), validUntil, now);
      return { quote, fair, unitPriceMicros, index };
    };

    const respondHouse = (h: HouseQuote) => c.json({
      market: market.address,
      quote: h.quote,
      source: 'house',
      maker: (h.quote.maker ?? market.maker).toLowerCase(),
      fairMicros: h.fair.toString(),
      spreadBps: config!.spreadBps.toString(),
      totalMicros: (req.units * h.unitPriceMicros).toString(),
      ...feeFields(req.units * h.unitPriceMicros),
      indexE6: h.index.indexE6,
      evidenceHash: h.index.evidenceHash,
    });

    if (!v2) {
      const result = await house();
      return 'quote' in result ? respondHouse(result) : c.json(result.body, result.status as 400 | 409 | 503);
    }

    // v2: best price across the house and the book; the fill must go to the quote's own maker.
    if (now >= market.expiry) return c.json({ error: 'market_closed' }, 409);
    const [houseResult, bookFill] = await Promise.all([
      house().catch((): QuoteOutcome => ({ status: 502, body: { error: 'house_quote_failed' } })),
      readNonceUsed
        ? bestBookQuote(db, { readInventory, readNonceUsed }, market, req.side, req.units, req.taker, now)
        : Promise.resolve(null),
    ]);
    const houseOk = 'quote' in houseResult ? houseResult : null;
    const bookWins = bookFill !== null && (!houseOk || bookFill.quote.unitPriceMicros < houseOk.unitPriceMicros);
    if (!bookWins) {
      if (houseOk) return respondHouse(houseOk);
      const failure = houseResult as QuoteOutcome;
      return c.json(failure.body, failure.status as 400 | 409 | 502 | 503);
    }
    const best = bookFill!.quote;
    const index = latestAnchoredSnapshot(db, market.seriesId);
    const fair = index ? fairMicros(req.side, BigInt(index.indexE6), BigInt(market.lowerE6), BigInt(market.upperE6)) : null;
    return c.json({
      market: market.address,
      quote: toSignedQuoteJson(best),
      source: 'book',
      maker: best.maker,
      fairMicros: fair === null ? null : fair.toString(),
      spreadBps: null,
      totalMicros: (req.units * best.unitPriceMicros).toString(),
      ...feeFields(req.units * best.unitPriceMicros),
      indexE6: index?.indexE6 ?? null,
      evidenceHash: index?.evidenceHash ?? null,
      ...(houseOk ? { houseUnitPriceMicros: houseOk.unitPriceMicros.toString() } : {}),
    });
  });
}
