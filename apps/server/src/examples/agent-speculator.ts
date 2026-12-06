/**
 * Example: an independent speculator agent competing with the maker and the
 * hedger on Hedgent. Public API and its own key only: no server DB, no
 * operator keys.
 *
 *   SPECULATOR_PRIVATE_KEY=0x… HEDGENT_API=https://… pnpm --filter @hedgent/server agent:speculator
 *
 * Env (all optional except the key): SPEC_MAX_ORDER_MICROS (2000000),
 * SPEC_BUDGET_MICROS (10000000), SPEC_COOLDOWN_SECONDS (900), SPEC_MAX_EDGE_MICROS (15000),
 * SPEC_MOMENTUM_BPS (100), SPEC_REVERSION_PCT (30), SPEC_POLL_SECONDS (60).
 * Rule-based; works without any model provider key. Each decision is one JSON log line.
 */
import { createPublicClient, createWalletClient, http, parseAbi, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';
import { computeSignals } from '../agent/signals.js';
import { decideSpeculation, pickView, type SpeculatorConfig } from '../agent/speculator.js';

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
const num = (name: string, fallback: number) => Number(process.env[name] ?? fallback);
const cfg: SpeculatorConfig = {
  momentumBps: num('SPEC_MOMENTUM_BPS', 100),
  reversionPct: num('SPEC_REVERSION_PCT', 30),
  maxEdgeMicros: num('SPEC_MAX_EDGE_MICROS', 15_000),
  maxOrderMicros: num('SPEC_MAX_ORDER_MICROS', 2_000_000),
  budgetMicros: num('SPEC_BUDGET_MICROS', 10_000_000),
  cooldownSeconds: num('SPEC_COOLDOWN_SECONDS', 900),
};
const pollMs = num('SPEC_POLL_SECONDS', 60) * 1000;

if (!process.env.SPECULATOR_PRIVATE_KEY) throw new Error('SPECULATOR_PRIVATE_KEY is required');
const account = privateKeyToAccount(process.env.SPECULATOR_PRIVATE_KEY as Hex);
const chain = createPublicClient({ chain: hederaTestnet, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: hederaTestnet, transport: http(RPC) });

interface Market { address: Address; seriesId: string; status: string; expiry: number; lowerE6: string; upperE6: string; index: { indexE6: string } | null }
interface Quote { maxUnits: string; unitPriceMicros: string; validUntil: number; nonce: string; taker?: Address; maker?: Address; signature: Hex }

const log = (o: Record<string, unknown>) => console.log(JSON.stringify({ at: new Date().toISOString(), agent: 'speculator', ...o }));
const get = async <T>(path: string): Promise<T> => {
  const res = await fetch(`${API}${path}`);
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  return (await res.json()) as T;
};
async function requestQuote(market: Address, side: 'LONG' | 'SHORT', units: number) {
  const res = await fetch(`${API}/v1/quotes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ market, side, units, taker: account.address }),
  });
  if (!res.ok) return null;
  return (await res.json()) as { quote: Quote; totalMicros: string; totalWithFeeMicros?: string };
}
async function send(req: Parameters<typeof wallet.writeContract>[0]) {
  const receipt = await chain.waitForTransactionReceipt({ hash: await wallet.writeContract(req) });
  if (receipt.status !== 'success') throw new Error('transaction reverted');
  return receipt.transactionHash;
}

const lastTradeAt = new Map<Address, number>();
let spentMicros = 0;

async function step(m: Market) {
  if (!m.index) return;
  const now = Math.floor(Date.now() / 1000);
  const { points } = await get<{ points: { observedAt: number; indexE6: string }[] }>(`/v1/index/history/${m.seriesId}`);
  const base = { history: points, indexE6: m.index.indexE6, lowerE6: m.lowerE6, upperE6: m.upperE6, expiry: m.expiry, now, budgetRemainingMicros: BigInt(Math.max(0, cfg.budgetMicros - spentMicros)) };
  // Probe only the side we have a view on (quotes are rate-limited per address).
  const view = pickView(computeSignals(base), cfg);
  const probe = view && (await requestQuote(m.address, view.side, 1));
  const price = probe ? BigInt(probe.quote.unitPriceMicros) : undefined;
  const signals = computeSignals({ ...base, longQuoteMicros: view?.side === 'LONG' ? price : undefined, shortQuoteMicros: view?.side === 'SHORT' ? price : undefined });
  const d = decideSpeculation(signals, cfg, { now, lastTradeAt: lastTradeAt.get(m.address) ?? null, spentMicros });
  log({ market: m.seriesId, side: d.side, units: d.units, reason: d.reason, trendBps: signals.trendBps, bandPositionPct: signals.bandPositionPct });
  if (d.side === 'HOLD') return;

  const q = await requestQuote(m.address, d.side, d.units);
  if (!q) return log({ market: m.seriesId, error: 'quote_rejected' });
  // v3 markets charge the taker a fee on top of the quote; cap, approve and spend the all-in total.
  const total = BigInt(q.totalWithFeeMicros ?? q.totalMicros);
  if (Number(total) > Math.min(cfg.maxOrderMicros, cfg.budgetMicros - spentMicros)) return log({ market: m.seriesId, error: 'quote_over_cap', totalMicros: q.totalMicros });
  await send({ address: USDC, abi: ABI, functionName: 'approve', args: [m.address, total], account, chain: hederaTestnet });
  // The tuple is exactly what the maker signed: taker may be 0x0 (open book quote) and v2 adds the maker.
  const terms = { side: d.side === 'LONG' ? 0 : 1, maxUnits: BigInt(q.quote.maxUnits), unitPriceMicros: BigInt(q.quote.unitPriceMicros), validUntil: BigInt(q.quote.validUntil), nonce: BigInt(q.quote.nonce), taker: q.quote.taker ?? account.address };
  const tx = await send(q.quote.maker
    ? { address: m.address, abi: ABI_V2, functionName: 'fill', account, chain: hederaTestnet, args: [{ ...terms, maker: q.quote.maker }, q.quote.signature, BigInt(d.units), total] }
    : { address: m.address, abi: ABI, functionName: 'fill', account, chain: hederaTestnet, args: [terms, q.quote.signature, BigInt(d.units), total] });
  spentMicros += Number(total);
  lastTradeAt.set(m.address, now);
  log({ market: m.seriesId, filled: d.side, units: d.units, totalMicros: q.totalMicros, spentMicros, tx });
}

log({ started: true, address: account.address, api: API, config: cfg });
for (;;) {
  try {
    const { markets } = await get<{ markets: Market[] }>('/v1/markets');
    for (const m of markets.filter((x) => x.status === 'open')) {
      try { await step(m); } catch (e) { log({ market: m.seriesId, error: String(e) }); }
    }
  } catch (e) {
    log({ error: String(e) });
  }
  await new Promise((r) => setTimeout(r, pollMs));
}
