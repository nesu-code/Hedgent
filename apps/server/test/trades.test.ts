import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics } from 'viem';
import { HEDGENT_MARKET_ABI } from '../src/chain/market.js';
import { readTrades } from '../src/market/trades.js';

const TAKER = '0xe07dC229d8F42F72DdD386281Da222a3C6E07142';
const MAKER = '0xCE39C28277c58e0C4c47Ac77e56797545e1F7A77';

function fillLog(side: number, units: bigint, total: bigint, ts: string) {
  return {
    timestamp: ts,
    transaction_hash: `0x${'ab'.repeat(32)}`,
    topics: encodeEventTopics({ abi: HEDGENT_MARKET_ABI, eventName: 'TradeFilled', args: { taker: TAKER, maker: MAKER, nonce: 7n } }),
    data: encodeAbiParameters([{ type: 'uint8' }, { type: 'uint256' }, { type: 'uint256' }], [side, units, total]),
  };
}

test('trades decode TradeFilled logs across pages and skip other events', async () => {
  const pages: Record<string, unknown> = {
    first: { logs: [fillLog(0, 2n, 1_020_000n, '1796496548.16'), { timestamp: '1', topics: [`0x${'00'.repeat(32)}`], data: '0x' }], links: { next: '/api/v1/contracts/0xm/results/logs?page=2' } },
    second: { logs: [fillLog(1, 1n, 510_000n, '1796496649.85')], links: { next: null } },
  };
  const fetcher = (async (url: RequestInfo | URL) =>
    new Response(JSON.stringify(String(url).includes('page=2') ? pages.second : pages.first))) as typeof fetch;

  const trades = await readTrades('0xm', fetcher);
  assert.equal(trades.length, 2);
  assert.deepEqual(
    trades.map((t) => [t.timestamp, t.side, t.units, t.unitPriceMicros]),
    [[1796496548, 'LONG', '2', '510000'], [1796496649, 'SHORT', '1', '510000']],
  );
  assert.equal(trades[0].taker, TAKER);
});
