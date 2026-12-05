/**
 * GET /v1/positions/:address — claims an address holds in every registered
 * market, valued at the settled payout (redeemable) or, before settlement, at
 * the fair value of the latest anchored index (mark).
 */
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import type { Address } from 'viem';
import { ERC20_ABI, EXPECTED_COLLATERAL_EVM } from '../chain/market.js';
import { rpc } from '../chain/rpc.js';
import { EVM_ADDRESS_RE } from '../lib/guards.js';
import { marketView } from './routes.js';
import { listMarkets } from './store.js';

export type BalanceReader = (token: Address, owner: Address) => Promise<bigint>;

/**
 * A Hedera account that never associated with an HTS token makes `balanceOf` revert instead of
 * returning 0, which would fail a whole positions request for any fresh wallet. A contract revert
 * is read as a zero balance; transport and other errors still propagate.
 */
export function zeroOnRevert(read: BalanceReader): BalanceReader {
  return async (token, owner) => {
    try {
      return await read(token, owner);
    } catch (err) {
      const e = err as { name?: string; shortMessage?: string; message?: string };
      const reverted = e?.name === 'ContractFunctionExecutionError' && /revert/i.test(e.shortMessage ?? e.message ?? '');
      if (reverted) return 0n;
      throw err;
    }
  };
}

export const chainBalance: BalanceReader = zeroOnRevert((token, owner) =>
  rpc.readContract({ address: token, abi: ERC20_ABI, functionName: 'balanceOf', args: [owner] }));

export function registerPositionRoutes(app: Hono, db: DatabaseSync, balanceOf: BalanceReader): void {
  app.get('/v1/positions/:address', async (c) => {
    const owner = c.req.param('address');
    if (!EVM_ADDRESS_RE.test(owner)) return c.json({ error: 'invalid_address' }, 400);

    const markets = listMarkets(db).map((m) => marketView(db, m));
    const [usdc, ...held] = await Promise.all([
      balanceOf(EXPECTED_COLLATERAL_EVM as Address, owner as Address),
      ...markets.map((m) => Promise.all([
        balanceOf(m.longToken as Address, owner as Address),
        balanceOf(m.shortToken as Address, owner as Address),
      ])),
    ]);

    const positions = markets.flatMap((m, i) => {
      const [long, short] = held[i] as [bigint, bigint];
      if (long === 0n && short === 0n) return [];
      const per = m.payouts
        ? { long: BigInt(m.payouts.longMicros), short: BigInt(m.payouts.shortMicros) }
        : m.fairMicros && { long: BigInt(m.fairMicros.long), short: BigInt(m.fairMicros.short) };
      return [{
        market: m.address,
        seriesId: m.seriesId,
        status: m.status,
        longUnits: long.toString(),
        shortUnits: short.toString(),
        valueMicros: per ? (long * per.long + short * per.short).toString() : null,
        valueKind: m.payouts ? 'redeemable' : 'mark',
      }];
    });
    return c.json({ address: owner, usdcMicros: usdc.toString(), positions });
  });
}
