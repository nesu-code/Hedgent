/** Shared runtime guards and identifier formats. One definition each. */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Canonical Hedera native account ID, `0.0.<n>`. */
export const ACCOUNT_ID_RE = /^0\.0\.[1-9]\d*$/;
/** EVM address, any case. */
export const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
/** Lowercase 32-byte hex (hashes, evidence IDs). */
export const HEX32_RE = /^0x[0-9a-f]{64}$/;
/** Benchmark series slug. */
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Lowercase UUID job ID. */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const INT64_MAX = 9_223_372_036_854_775_807n;
