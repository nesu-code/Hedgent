/** Shared plumbing for the private operator CLIs. */
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { resolveDbPath } from '../config.js';
import { initBenchmarkStore } from '../benchmark/store.js';
import { initHedgeStore } from '../agent/store.js';
import { initMarketStore } from '../market/store.js';
import { openState } from '../state/db.js';

// Prefix errors with the running CLI's file name, e.g. "market: …".
const CLI_NAME = path.basename(process.argv[1] ?? 'cli', path.extname(process.argv[1] ?? ''));

export function fail(message: string): never {
  console.error(`${CLI_NAME}: ${message}`);
  process.exit(1);
}

export function requiredEnv(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (!value || value.trim().length === 0) fail(`missing required env ${key}`);
  return value;
}

export function positiveIntEnv(env: NodeJS.ProcessEnv, key: string): bigint {
  const raw = requiredEnv(env, key);
  if (!/^[1-9]\d*$/.test(raw)) fail(`${key} must be a positive integer`);
  const value = BigInt(raw);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) fail(`${key} exceeds safe range`);
  return value;
}

/** Open the shared state DB with every store's schema in place. */
export function openOperatorDb(env: NodeJS.ProcessEnv): DatabaseSync {
  const db = openState(resolveDbPath(env));
  initBenchmarkStore(db);
  initHedgeStore(db);
  initMarketStore(db);
  return db;
}

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
