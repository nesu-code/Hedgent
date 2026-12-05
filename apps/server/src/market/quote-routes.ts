/**
 * POST /v1/quotes — the maker agent prices and signs a quote bound to the
 * caller's own address. The caller fills it from their wallet; the server
 * never holds a participant key and never submits the fill.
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
import { signQuote } from './quote.js';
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

export function registerQuoteRoutes(
  app: Hono,
  db: DatabaseSync,
  config: QuoteConfig | null,
  readInventory: InventoryReader,
  clock: () => number = () => Math.floor(Date.now() / 1000),
): void {
  const allow = rateLimiter(config?.perMinutePerTaker ?? 0);
  const makerAddress = config ? privateKeyToAccount(config.makerKey).address.toLowerCase() : null;

  app.post('/v1/quotes', async (c) => {
    if (!config || !makerAddress) return c.json({ error: 'quotes_disabled' }, 503);
    const req = parseRequest(await c.req.json().catch(() => null));
    if (typeof req === 'string') return c.json({ error: 'invalid_request', detail: req }, 400);

    const now = clock();
    if (!allow(req.taker.toLowerCase(), now)) return c.json({ error: 'rate_limited' }, 429);

    const market = readMarket(db, req.market);
    if (!market) return c.json({ error: 'market_not_found' }, 404);
    if (market.maker !== makerAddress) return c.json({ error: 'market_not_quoted_by_this_maker' }, 409);
    const validUntil = Math.min(now + config.ttlSeconds, market.expiry - 1);
    if (validUntil <= now) return c.json({ error: 'market_closed' }, 409);
    if (req.units > config.maxUnits) return c.json({ error: 'units_over_cap', maxUnits: config.maxUnits.toString() }, 400);

    const index = latestAnchoredSnapshot(db, market.seriesId);
    if (!index) return c.json({ error: 'no_anchored_index' }, 409);

    const claimToken = (req.side === 'LONG' ? market.longToken : market.shortToken) as Address;
    const inventory = await readInventory(claimToken, market.maker as Address, market.address as Address);
    if (inventory < req.units) return c.json({ error: 'insufficient_maker_inventory', available: inventory.toString() }, 409);

    const fair = fairMicros(req.side, BigInt(index.indexE6), BigInt(market.lowerE6), BigInt(market.upperE6));
    const unitPriceMicros = askMicros(fair, config.spreadBps);
    const nonce = BigInt(`0x${randomBytes(8).toString('hex')}`);
    const quote = await signQuote(config.makerKey, market.address as Address, {
      side: req.side, maxUnits: req.units, unitPriceMicros, validUntil, nonce, taker: req.taker,
    });

    db.prepare(
      `INSERT INTO quotes (nonce, market, side, units, unit_price_micros, fair_micros, taker, valid_until, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(quote.nonce, market.address, req.side, quote.maxUnits, quote.unitPriceMicros, fair.toString(), req.taker.toLowerCase(), validUntil, now);

    return c.json({
      market: market.address,
      quote,
      fairMicros: fair.toString(),
      spreadBps: config.spreadBps.toString(),
      totalMicros: (req.units * unitPriceMicros).toString(),
      indexE6: index.indexE6,
      evidenceHash: index.evidenceHash,
    });
  });
}
