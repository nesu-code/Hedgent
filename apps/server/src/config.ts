import path from 'node:path';
import { fileURLToPath } from 'node:url';

// src/config.ts and the bundled dist/index.js sit at the same depth
// (apps/server/src/ and apps/server/dist/), so one resolution serves both.
const here = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(here, '../../..');

const ACCOUNT_ID_RE = /^0\.0\.[1-9]\d*$/;

export interface InferenceConfig {
  routeToken: string;
  priceMicros: bigint;
  payeeAccountId: string;
  payerAccountId: string;
  openaiApiKey: string;
  model: string;
  publicOrigin: string;
}

export function resolveDbPath(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.HEDGENT_DB_PATH;
  if (configured && configured.trim().length > 0) return path.resolve(configured);
  return path.join(REPO_ROOT, 'data', 'hedgent.sqlite');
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
const INFERENCE_ENV_KEYS = [
  ...INFERENCE_ACTIVATION_KEYS,
  'OPENAI_API_KEY',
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
  const priceMicros = BigInt(env.INFERENCE_PRICE_MICROS!);
  if (priceMicros <= 0n || priceMicros > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('INFERENCE_PRICE_MICROS must be a positive safe integer');
  }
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
  const publicOrigin = resolvePublicOrigin(env.HEDGENT_PUBLIC_ORIGIN!);

  return {
    routeToken,
    priceMicros,
    payeeAccountId,
    payerAccountId,
    openaiApiKey: env.OPENAI_API_KEY!,
    model: env.INFERENCE_MODEL!,
    publicOrigin,
  };
}
