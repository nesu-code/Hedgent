import path from 'node:path';
import { resolveLlmConfig, type LlmConfig } from './llm/gateway.js';
import { fileURLToPath } from 'node:url';
import { ACCOUNT_ID_RE } from './lib/guards.js';

// src/config.ts and the bundled dist/index.js sit at the same depth
// (apps/server/src/ and apps/server/dist/), so one resolution serves both.
const here = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(here, '../../..');

export interface InferenceConfig {
  routeToken: string;
  priceMicros: bigint;
  payeeAccountId: string;
  payerAccountId: string;
  llm: LlmConfig;
  model: string;
  publicOrigin: string;
}

export function resolveDbPath(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.HEDGENT_DB_PATH;
  if (configured === ':memory:') return configured;
  if (configured && configured.trim().length > 0) return path.resolve(configured);
  return path.join(REPO_ROOT, 'data', 'hedgent.sqlite');
}

/** Operator-declared exposure profile; a missing file means "not configured". */
export function resolveExposuresPath(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.HEDGENT_EXPOSURES_FILE;
  if (configured && configured.trim().length > 0) return path.resolve(configured);
  return path.join(REPO_ROOT, 'data', 'exposures.json');
}

function isLoopbackHttp(url: URL): boolean {
  return (
    url.protocol === 'http:' &&
    (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]')
  );
}

export function resolvePublicOrigin(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('HEDGENT_PUBLIC_ORIGIN must be an absolute URL');
  }
  if (url.username || url.password) {
    throw new Error('HEDGENT_PUBLIC_ORIGIN must not embed credentials');
  }
  if (url.protocol === 'https:' || isLoopbackHttp(url)) {
    if (url.pathname !== '/' || url.search || url.hash) {
      throw new Error('HEDGENT_PUBLIC_ORIGIN must be a bare origin, no path/query/fragment');
    }
    return url.origin;
  }
  throw new Error('HEDGENT_PUBLIC_ORIGIN must be HTTPS, or loopback HTTP for private development');
}

// Activation keys: only these decide the feature is intended at all.
const INFERENCE_ACTIVATION_KEYS = [
  'INFERENCE_ROUTE_TOKEN',
  'INFERENCE_PRICE_MICROS',
  'INFERENCE_PAYEE_ID',
  'INFERENCE_PAYER_ID',
  'INFERENCE_MODEL',
] as const;

// Once activated, every variable is required — including the shared provider
// key and public origin, which never activate the feature on their own.
// The provider key is resolved by the LLM gateway and never activates inference.
const INFERENCE_ENV_KEYS = [
  ...INFERENCE_ACTIVATION_KEYS,
  'HEDGENT_PUBLIC_ORIGIN',
] as const;

/**
 * All-or-nothing inference configuration. Returns null when no inference
 * variable is set (route serves an explicit disabled 503). Throws when the
 * configuration is partial or invalid — a half-configured payment route must
 * never start.
 */
export function resolveInferenceConfig(env: NodeJS.ProcessEnv = process.env): InferenceConfig | null {
  const activated = INFERENCE_ACTIVATION_KEYS.some((k) => env[k] && env[k]!.trim().length > 0);
  const present = activated ? INFERENCE_ENV_KEYS.filter((k) => env[k] && env[k]!.trim().length > 0) : [];
  if (present.length === 0) return null;
  const missing = INFERENCE_ENV_KEYS.filter((k) => !present.includes(k));
  if (missing.length > 0) {
    throw new Error(`Partial inference configuration; missing: ${missing.join(', ')}`);
  }

  const routeToken = env.INFERENCE_ROUTE_TOKEN!;
  if (routeToken.length < 32) {
    throw new Error('INFERENCE_ROUTE_TOKEN must be at least 32 characters');
  }
  const priceMicros = parsePositiveMicros(env.INFERENCE_PRICE_MICROS!, 'INFERENCE_PRICE_MICROS');
  const payeeAccountId = env.INFERENCE_PAYEE_ID!;
  const payerAccountId = env.INFERENCE_PAYER_ID!;
  for (const [name, id] of [
    ['INFERENCE_PAYEE_ID', payeeAccountId],
    ['INFERENCE_PAYER_ID', payerAccountId],
  ] as const) {
    if (!ACCOUNT_ID_RE.test(id)) throw new Error(`${name} must be a canonical 0.0.<id> account`);
  }
  if (payeeAccountId === payerAccountId) {
    throw new Error('INFERENCE_PAYEE_ID and INFERENCE_PAYER_ID must be distinct accounts');
  }
  if (payeeAccountId === FACILITATOR_FEE_PAYER_ID || payerAccountId === FACILITATOR_FEE_PAYER_ID) {
    throw new Error('inference accounts must be distinct from the facilitator fee payer');
  }
  const publicOrigin = resolvePublicOrigin(env.HEDGENT_PUBLIC_ORIGIN!);

  return {
    routeToken,
    priceMicros,
    payeeAccountId,
    payerAccountId,
    llm: resolveLlmConfig(env),
    model: env.INFERENCE_MODEL!,
    publicOrigin,
  };
}

const FACILITATOR_FEE_PAYER_ID = '0.0.7162784';
const POSITIVE_DECIMAL_RE = /^[1-9]\d*$/;

function parsePositiveMicros(raw: string, name: string): bigint {
  if (!POSITIVE_DECIMAL_RE.test(raw)) throw new Error(`${name} must be a canonical positive decimal integer`);
  const value = BigInt(raw);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`${name} exceeds safe integer range`);
  return value;
}

export function parseCanonicalAccountId(raw: string, name: string): string {
  if (!ACCOUNT_ID_RE.test(raw)) throw new Error(`${name} must be a canonical 0.0.<id> account`);
  return raw;
}

export interface SnapshotSalesConfig {
  buyerAccountId: string;
  payeeAccountId: string;
  priceMicros: bigint;
  publicOrigin: string;
}

const SNAPSHOT_ENV_KEYS = ['SNAPSHOT_BUYER_ID', 'SNAPSHOT_PAYEE_ID', 'SNAPSHOT_PRICE_MICROS'] as const;

/**
 * All-or-nothing snapshot-sales configuration for the external buyer pilot.
 * Disabled (null) unless a snapshot-specific key is set; partial configuration
 * is a boot-time error. The buyer allowlist is a single native account ID —
 * buyers can never put a non-buyer ID in the URL because the resource identity
 * is derived server-side from this config, not from caller input.
 */
export function resolveSnapshotSalesConfig(env: NodeJS.ProcessEnv = process.env): SnapshotSalesConfig | null {
  const present = SNAPSHOT_ENV_KEYS.filter((k) => env[k] && env[k]!.trim().length > 0);
  if (present.length === 0) return null;
  const missing = SNAPSHOT_ENV_KEYS.filter((k) => !present.includes(k));
  if (missing.length > 0 || !env.HEDGENT_PUBLIC_ORIGIN || env.HEDGENT_PUBLIC_ORIGIN.trim().length === 0) {
    throw new Error(`Partial snapshot sales configuration; missing: ${[...missing, ...(env.HEDGENT_PUBLIC_ORIGIN ? [] : ['HEDGENT_PUBLIC_ORIGIN'])].join(', ')}`);
  }
  const buyerAccountId = parseCanonicalAccountId(env.SNAPSHOT_BUYER_ID!, 'SNAPSHOT_BUYER_ID');
  const payeeAccountId = parseCanonicalAccountId(env.SNAPSHOT_PAYEE_ID!, 'SNAPSHOT_PAYEE_ID');
  if (buyerAccountId === payeeAccountId) throw new Error('snapshot buyer and seller must be distinct accounts');
  for (const id of [buyerAccountId, payeeAccountId]) {
    if (id === FACILITATOR_FEE_PAYER_ID) throw new Error('snapshot accounts must be distinct from the facilitator fee payer');
  }
  return {
    buyerAccountId,
    payeeAccountId,
    priceMicros: parsePositiveMicros(env.SNAPSHOT_PRICE_MICROS!, 'SNAPSHOT_PRICE_MICROS'),
    publicOrigin: resolvePublicOrigin(env.HEDGENT_PUBLIC_ORIGIN!),
  };
}
