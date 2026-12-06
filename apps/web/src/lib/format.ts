/** Exact micro-unit (1e-6) decimal string, e.g. "1250000" → "1.250000". Handles negatives. */
export function formatMicros(value: string | bigint): string {
  const n = BigInt(value);
  const abs = n < 0n ? -n : n;
  return `${n < 0n ? '-' : ''}${abs / 1_000_000n}.${(abs % 1_000_000n).toString().padStart(6, '0')}`;
}

/** Micro-USD per million tokens (or per hour) as "$x.xxxxxx/M". */
export function formatRate(microsPerMillion: string): string {
  return `$${formatMicros(microsPerMillion)}/M`;
}

export function shortId(id: string): string {
  return id.length > 13 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

export function formatUtc(unixSeconds: number): string {
  return `${new Date(unixSeconds * 1000).toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

export function formatDuration(seconds: number): string {
  if (seconds <= 0) return 'expired';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** LONG payout per claim (USD) at an index, exactly as HedgentMarket.settle computes it. */
export function longPayoutUsd(indexE6: string, lowerE6: string, upperE6: string): number {
  const [i, lo, hi] = [BigInt(indexE6), BigInt(lowerE6), BigInt(upperE6)];
  if (i <= lo) return 0;
  if (i >= hi) return 1;
  return Number(((i - lo) * 1_000_000n) / (hi - lo)) / 1_000_000;
}

/** Time left in everyday words: "6 days" from two days up, else "5h 46m". */
export function formatLeft(seconds: number): string {
  if (seconds >= 2 * 86400) return `${Math.floor(seconds / 86400)} days`;
  return formatDuration(seconds);
}
