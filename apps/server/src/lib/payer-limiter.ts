const RATE_WINDOW_MS = 60_000;
const RATE_MAX_TRACKED = 10_000;

/**
 * In-memory fixed-window limiter keyed by verified payer account. Fails closed
 * when the table is full of live windows.
 */
export function makePayerLimiter(limit: number, now: () => number = Date.now) {
  const windows = new Map<string, { start: number; count: number }>();
  return (payer: string): boolean => {
    const t = now();
    if (windows.size >= RATE_MAX_TRACKED) {
      for (const [k, w] of windows) if (t - w.start >= RATE_WINDOW_MS) windows.delete(k);
      if (windows.size >= RATE_MAX_TRACKED) return false;
    }
    const w = windows.get(payer);
    if (!w || t - w.start >= RATE_WINDOW_MS) {
      windows.set(payer, { start: t, count: 1 });
      return true;
    }
    w.count++;
    return w.count <= limit;
  };
}
