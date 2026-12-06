/**
 * GET /v1/markets/:address/trades — every fill on a market, decoded from the
 * contract's TradeFilled events on the Mirror Node. On-chain data only; the
 * server adds nothing it did not read from the ledger.
 */
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { decodeEventLog, type Hex } from 'viem';
import { HEDGENT_MARKET_ABI, HEDGENT_MARKET_V3_ABI } from '../chain/market.js';
import { MIRROR_API, txLink } from '../chain/explorer.js';
import { EVM_ADDRESS_RE, isRecord } from '../lib/guards.js';
import { readMarket } from './store.js';

const MAX_PAGES = 10;

export interface Trade {
  timestamp: number;
  side: 'LONG' | 'SHORT';
  units: string;
  unitPriceMicros: string;
  /** Price paid to the maker (excludes the v3 taker fee). */
  totalMicros: string;
  /** v3 only: fee the taker paid on top, to the fee recipient. */
  feeMicros?: string;
  taker: string;
  maker: string;
  txHash: string;
  hashscanUrl: string | null;
}

export async function readTrades(market: string, fetcher: typeof fetch = fetch): Promise<Trade[]> {
  const trades: Trade[] = [];
  let next: string | null = `/contracts/${market}/results/logs?order=asc&limit=100`;
  for (let page = 0; next && page < MAX_PAGES; page++) {
    const res: Response = await fetcher(`${MIRROR_API}${next.replace(/^\/api\/v1/, '')}`, { signal: AbortSignal.timeout(10_000), redirect: 'error' });
    if (!res.ok) throw new Error(`mirror logs HTTP ${res.status}`);
    const body: unknown = await res.json();
    if (!isRecord(body) || !Array.isArray(body.logs)) throw new Error('mirror logs malformed');
    for (const log of body.logs) {
      if (!isRecord(log) || !Array.isArray(log.topics) || typeof log.data !== 'string') continue;
      try {
        const topics = log.topics as [Hex, ...Hex[]];
        const data = log.data as Hex;
        // v3's TradeFilled has an extra feeMicros field (its own topic); v1/v2 share the original.
        let feeMicros: bigint | undefined;
        let event;
        try {
          const v3 = decodeEventLog({ abi: HEDGENT_MARKET_V3_ABI, topics, data });
          if (v3.eventName !== 'TradeFilled') continue;
          feeMicros = v3.args.feeMicros;
          event = v3;
        } catch {
          event = decodeEventLog({ abi: HEDGENT_MARKET_ABI, topics, data });
          if (event.eventName !== 'TradeFilled') continue;
        }
        const { side, units, totalMicros, taker, maker } = event.args;
        trades.push({
          timestamp: Math.floor(Number(log.timestamp)),
          side: side === 0 ? 'LONG' : 'SHORT',
          units: units.toString(),
          unitPriceMicros: (totalMicros / units).toString(),
          totalMicros: totalMicros.toString(),
          ...(feeMicros !== undefined ? { feeMicros: feeMicros.toString() } : {}),
          taker,
          maker,
          txHash: String(log.transaction_hash),
          hashscanUrl: txLink(String(log.transaction_hash)),
        });
      } catch {
        // Other events of the market (mint, settle, redeem) are not trades.
      }
    }
    next = isRecord(body.links) && typeof body.links.next === 'string' ? body.links.next : null;
  }
  return trades;
}

export function registerTradeRoutes(app: Hono, db: DatabaseSync, fetcher: typeof fetch = fetch): void {
  app.get('/v1/markets/:address/trades', async (c) => {
    const address = c.req.param('address');
    if (!EVM_ADDRESS_RE.test(address)) return c.json({ error: 'invalid_market_address' }, 400);
    if (!readMarket(db, address)) return c.json({ error: 'market_not_found' }, 404);
    try {
      return c.json({ market: address.toLowerCase(), trades: await readTrades(address.toLowerCase(), fetcher) });
    } catch {
      return c.json({ error: 'mirror_unavailable' }, 502);
    }
  });
}
