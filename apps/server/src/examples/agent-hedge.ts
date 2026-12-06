/**
 * Example: an external AI agent hedges its own inference bill on Hedgent.
 *
 *   AGENT_PRIVATE_KEY=0x… HEDGENT_API=https://… tsx src/examples/agent-hedge.ts [LONG|SHORT] [units]
 *
 * Uses only the public API and the agent's own wallet — no Hedgent account,
 * no server-held keys. The agent needs test HBAR (gas) and test USDC.
 *   1. GET  /v1/markets        → pick an open market
 *   2. POST /v1/quotes         → maker-signed quote bound to this wallet
 *   3. USDC.approve + market.fill, signed locally
 *   4. after settlement: claim.approve + market.redeem
 */
import { createPublicClient, createWalletClient, http, parseAbi, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';

const API = process.env.HEDGENT_API ?? 'http://localhost:3001';
const RPC = 'https://testnet.hashio.io/api';
const USDC: Address = '0x0000000000000000000000000000000000068cda';
const ABI = parseAbi([
  'function approve(address spender, uint256 amount) returns (bool)',
  'function fill((uint8 side,uint256 maxUnits,uint256 unitPriceMicros,uint64 validUntil,uint256 nonce,address taker) q, bytes makerSig, uint256 units, uint256 maxTotalMicros)',
]);
// v2 markets (market.version === 2): the quote names its own maker, which the fill tuple must carry.
const ABI_V2 = parseAbi([
  'function fill((uint8 side,uint256 maxUnits,uint256 unitPriceMicros,uint64 validUntil,uint256 nonce,address taker,address maker) q, bytes makerSig, uint256 units, uint256 maxTotalMicros)',
]);

const side = (process.argv[2] ?? 'LONG') as 'LONG' | 'SHORT';
const units = Number(process.argv[3] ?? 1);
const account = privateKeyToAccount(process.env.AGENT_PRIVATE_KEY as Hex);
const chain = createPublicClient({ chain: hederaTestnet, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: hederaTestnet, transport: http(RPC) });

async function send(label: string, req: Parameters<typeof wallet.writeContract>[0]) {
  const hash = await wallet.writeContract(req);
  const receipt = await chain.waitForTransactionReceipt({ hash });
  console.log(`${label}: ${receipt.status} https://hashscan.io/testnet/transaction/${hash}`);
  if (receipt.status !== 'success') throw new Error(`${label} reverted`);
}

const { markets } = (await (await fetch(`${API}/v1/markets`)).json()) as { markets: { address: Address; seriesId: string; status: string; fairMicros: { long: string; short: string } | null }[] };
const market = markets.find((m) => m.status === 'open');
if (!market) throw new Error('no open market');
console.log(`market ${market.seriesId} fair LONG ${market.fairMicros?.long} SHORT ${market.fairMicros?.short}`);

const res = await fetch(`${API}/v1/quotes`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ market: market.address, side, units, taker: account.address }),
});
const { quote, totalMicros: quotedMicros, totalWithFeeMicros } = (await res.json()) as { quote: { maxUnits: string; unitPriceMicros: string; validUntil: number; nonce: string; taker?: Address; maker?: Address; signature: Hex }; totalMicros: string; totalWithFeeMicros?: string };
if (!res.ok) throw new Error(`quote rejected: ${JSON.stringify(quote)}`);
// v3 markets charge the taker a fee on top of the quote: approve and cap the all-in total.
const totalMicros = totalWithFeeMicros ?? quotedMicros;
console.log(`quote ${units} ${side} @ ${quote.unitPriceMicros} micro-USDC, total ${totalMicros}`);

await send('approve USDC', { address: USDC, abi: ABI, functionName: 'approve', args: [market.address, BigInt(totalMicros)], account, chain: hederaTestnet });
// The tuple is exactly what the maker signed: taker may be 0x0 (open book quote) and v2 adds the maker.
const terms = {
  side: side === 'LONG' ? 0 : 1, maxUnits: BigInt(quote.maxUnits), unitPriceMicros: BigInt(quote.unitPriceMicros),
  validUntil: BigInt(quote.validUntil), nonce: BigInt(quote.nonce), taker: quote.taker ?? account.address,
};
await send(`fill ${side}`, quote.maker
  ? { address: market.address, abi: ABI_V2, functionName: 'fill', args: [{ ...terms, maker: quote.maker }, quote.signature, BigInt(units), BigInt(totalMicros)], account, chain: hederaTestnet }
  : { address: market.address, abi: ABI, functionName: 'fill', args: [terms, quote.signature, BigInt(units), BigInt(totalMicros)], account, chain: hederaTestnet });
console.log(`positions: ${JSON.stringify(await (await fetch(`${API}/v1/positions/${account.address}`)).json())}`);
