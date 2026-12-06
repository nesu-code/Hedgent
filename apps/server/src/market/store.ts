/**
 * Market registry: every deployed HedgentMarket the public app can trade.
 * Rows mirror immutable on-chain config, so they are written once and never
 * updated. Live state (settlement, payouts) comes from market_actions.
 */
import type { DatabaseSync } from 'node:sqlite';
import { initSettlementStore } from './observation.js';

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
  /** HedgentMarket contract version; absent means 1 (every market deployed before v2). */
  version?: 1 | 2 | 3;
  /** v3 only: the publisher quorum, its threshold and the taker fee frozen at deploy. */
  publishers?: string[];
  threshold?: number;
  feeBps?: number;
  feeRecipient?: string;
}

export function initMarketStore(db: DatabaseSync): void {
  initSettlementStore(db);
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
  // Additive migration: rows written before v2 default to contract version 1.
  const cols = db.prepare('PRAGMA table_info(markets)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'version')) {
    db.exec('ALTER TABLE markets ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK(version IN (1, 2, 3))');
  }
  // v3 widened the version check: rebuild a table created with the v2-era constraint.
  const ddl = String((db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'markets'").get() as { sql: string }).sql);
  if (/version\s+IN\s*\(1,\s*2\)/i.test(ddl)) {
    db.exec('BEGIN');
    try {
      db.exec(`
        CREATE TABLE markets_v3 (
          address TEXT PRIMARY KEY CHECK(address = lower(address)),
          series_id TEXT NOT NULL UNIQUE,
          long_token TEXT NOT NULL,
          short_token TEXT NOT NULL,
          maker TEXT NOT NULL,
          expiry INTEGER NOT NULL,
          settlement_deadline INTEGER NOT NULL CHECK(settlement_deadline > expiry),
          lower_e6 TEXT NOT NULL,
          upper_e6 TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          version INTEGER NOT NULL DEFAULT 1 CHECK(version IN (1, 2, 3))
        ) STRICT;
        INSERT INTO markets_v3 SELECT address, series_id, long_token, short_token, maker, expiry, settlement_deadline, lower_e6, upper_e6, created_at, version FROM markets;
        DROP TABLE markets;
        ALTER TABLE markets_v3 RENAME TO markets;
      `);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  const have = new Set((db.prepare('PRAGMA table_info(markets)').all() as { name: string }[]).map((c) => c.name));
  if (!have.has('publishers_json')) db.exec('ALTER TABLE markets ADD COLUMN publishers_json TEXT');
  if (!have.has('threshold')) db.exec('ALTER TABLE markets ADD COLUMN threshold INTEGER');
  if (!have.has('fee_bps')) db.exec('ALTER TABLE markets ADD COLUMN fee_bps INTEGER');
  if (!have.has('fee_recipient')) db.exec('ALTER TABLE markets ADD COLUMN fee_recipient TEXT');
}

/** Insert once; returns false when the address is already registered. */
export function registerMarket(db: DatabaseSync, m: MarketRecord): boolean {
  const result = db.prepare(
    `INSERT OR IGNORE INTO markets (address, series_id, long_token, short_token, maker, expiry, settlement_deadline, lower_e6, upper_e6, created_at, version, publishers_json, threshold, fee_bps, fee_recipient)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    m.address.toLowerCase(), m.seriesId, m.longToken.toLowerCase(), m.shortToken.toLowerCase(), m.maker.toLowerCase(),
    m.expiry, m.settlementDeadline, m.lowerE6, m.upperE6, m.createdAt, m.version ?? 1,
    m.publishers ? JSON.stringify(m.publishers.map((a) => a.toLowerCase())) : null, m.threshold ?? null, m.feeBps ?? null, m.feeRecipient?.toLowerCase() ?? null,
  );
  return Number(result.changes) === 1;
}

const COLUMNS = 'address, series_id, long_token, short_token, maker, expiry, settlement_deadline, lower_e6, upper_e6, created_at, version, publishers_json, threshold, fee_bps, fee_recipient';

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
    version: Number(row.version) === 3 ? 3 : Number(row.version) === 2 ? 2 : 1,
    ...(row.publishers_json ? { publishers: JSON.parse(String(row.publishers_json)) as string[] } : {}),
    ...(row.threshold !== null && row.threshold !== undefined ? { threshold: Number(row.threshold) } : {}),
    ...(row.fee_bps !== null && row.fee_bps !== undefined ? { feeBps: Number(row.fee_bps) } : {}),
    ...(row.fee_recipient ? { feeRecipient: String(row.fee_recipient) } : {}),
  };
}

export function listMarkets(db: DatabaseSync): MarketRecord[] {
  return (db.prepare(`SELECT ${COLUMNS} FROM markets ORDER BY expiry DESC`).all() as Record<string, unknown>[]).map(toRecord);
}

export function readMarket(db: DatabaseSync, address: string): MarketRecord | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM markets WHERE address = ?`).get(address.toLowerCase());
  return row ? toRecord(row as Record<string, unknown>) : null;
}
