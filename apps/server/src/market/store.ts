/**
 * Market registry: every deployed HedgentMarket the public app can trade.
 * Rows mirror immutable on-chain config, so they are written once and never
 * updated. Live state (settlement, payouts) comes from market_actions.
 */
import type { DatabaseSync } from 'node:sqlite';

export interface MarketRecord {
  address: string;
  seriesId: string;
  longToken: string;
  shortToken: string;
  maker: string;
  expiry: number;
  settlementDeadline: number;
  lowerE6: string;
  upperE6: string;
  createdAt: number;
}

export function initMarketStore(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS markets (
      address TEXT PRIMARY KEY CHECK(address = lower(address)),
      series_id TEXT NOT NULL UNIQUE,
      long_token TEXT NOT NULL,
      short_token TEXT NOT NULL,
      maker TEXT NOT NULL,
      expiry INTEGER NOT NULL,
      settlement_deadline INTEGER NOT NULL CHECK(settlement_deadline > expiry),
      lower_e6 TEXT NOT NULL,
      upper_e6 TEXT NOT NULL,
      created_at INTEGER NOT NULL
    ) STRICT;
  `);
}

/** Insert once; returns false when the address is already registered. */
export function registerMarket(db: DatabaseSync, m: MarketRecord): boolean {
  const result = db.prepare(
    `INSERT OR IGNORE INTO markets (address, series_id, long_token, short_token, maker, expiry, settlement_deadline, lower_e6, upper_e6, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    m.address.toLowerCase(), m.seriesId, m.longToken.toLowerCase(), m.shortToken.toLowerCase(), m.maker.toLowerCase(),
    m.expiry, m.settlementDeadline, m.lowerE6, m.upperE6, m.createdAt,
  );
  return Number(result.changes) === 1;
}

const COLUMNS = 'address, series_id, long_token, short_token, maker, expiry, settlement_deadline, lower_e6, upper_e6, created_at';

function toRecord(row: Record<string, unknown>): MarketRecord {
  return {
    address: String(row.address),
    seriesId: String(row.series_id),
    longToken: String(row.long_token),
    shortToken: String(row.short_token),
    maker: String(row.maker),
    expiry: Number(row.expiry),
    settlementDeadline: Number(row.settlement_deadline),
    lowerE6: String(row.lower_e6),
    upperE6: String(row.upper_e6),
    createdAt: Number(row.created_at),
  };
}

export function listMarkets(db: DatabaseSync): MarketRecord[] {
  return (db.prepare(`SELECT ${COLUMNS} FROM markets ORDER BY expiry DESC`).all() as Record<string, unknown>[]).map(toRecord);
}

export function readMarket(db: DatabaseSync, address: string): MarketRecord | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM markets WHERE address = ?`).get(address.toLowerCase());
  return row ? toRecord(row as Record<string, unknown>) : null;
}
