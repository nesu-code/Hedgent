/**
 * Example: an independent market-maker agent on Hedgent. Anyone can run it with
 * their own key; Hedgent never holds it. Public API and the agent's own wallet only.
 *
 *   MAKER2_PRIVATE_KEY=0x… HEDGENT_API=https://… pnpm --filter @hedgent/server agent:maker
 *
 * What it does, per open v2 market (permissionless makers, HedgentMarketV2):
 *   1. mint a LONG+SHORT pair with its own USDC through the public contract (1 USDC per pair),
 *      never holding more than MAKER_INVENTORY_CAP pairs of either side;
 *   2. approve the market for exactly the claims it holds;
 *   3. post two sell quotes (one per side) to POST /v1/book/:market, priced at the market's
 *      fair value plus a spread, tightened a little on the side it holds more of;
 *   4. refresh each quote before it expires, and cancel on-chain a quote that went stale
 *      against a moved fair value so nobody can hit an old price;
 *   5. after settlement, redeem whatever it still holds.
 * It earns the spread when takers buy. It is rule-based: no model provider key is needed.
 *
 * Needs: test HBAR for gas, test USDC, and the account associated with USDC and with the market's
 * claim tokens (the agent tries HIP-719 `associate()` once and logs the result; if the network
 * refuses, associate manually). The unsold side is directional risk: a maker that keeps one
 * side as inventory loses if the index moves against it. Caps below bound that, they do not remove it.
 *
 * Env (all optional except the key): MAKER_SPREAD_BPS (300), MAKER_QUOTE_UNITS (3),
 * MAKER_INVENTORY_CAP (10 pairs), MAKER_MINT_PAIRS (5), MAKER_TTL_SECONDS (120, max 600),
 * MAKER_SKEW_BPS_PER_UNIT (20), MAKER_CANCEL_BPS (200), MAKER_POLL_SECONDS (30),
 * MAKER_MIN_SECONDS_LEFT (180).
 */
import { createPublicClient, createWalletClient, http, parseAbi, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';
import { askPrice } from '../agent/maker-pricing.js';

const API = process.env.HEDGENT_API ?? 'http://localhost:3001';
const RPC = 'https://testnet.hashio.io/api';
const USDC: Address = '0x0000000000000000000000000000000000068cda';
const ZERO: Address = '0x0000000000000000000000000000000000000000';
const MICROS = 1_000_000n;

const ABI = parseAbi([
  'function mintPair(uint256 units)',
  'function cancelQuote(uint256 nonce)',
  'function redeem(uint8 side, uint256 units)',
]);
const ERC20 = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);
const HRC719 = parseAbi(['function associate() returns (uint256)', 'function isAssociated() view returns (bool)']);
const QUOTE_TYPES = {
  Quote: [
    { name: 'side', type: 'uint8' }, { name: 'maxUnits', type: 'uint256' }, { name: 'unitPriceMicros', type: 'uint256' },
    { name: 'validUntil', type: 'uint64' }, { name: 'nonce', type: 'uint256' }, { name: 'taker', type: 'address' },
    { name: 'maker', type: 'address' },
  ],
} as const;

const num = (name: string, fallback: number) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a non-negative number`);
  return value;
};
const cfg = {
  spreadBps: BigInt(num('MAKER_SPREAD_BPS', 300)),
  quoteUnits: BigInt(num('MAKER_QUOTE_UNITS', 3)),
  inventoryCap: BigInt(num('MAKER_INVENTORY_CAP', 10)),
  mintPairs: BigInt(num('MAKER_MINT_PAIRS', 5)),
  ttlSeconds: Math.min(600, Math.max(30, num('MAKER_TTL_SECONDS', 120))),
  skewBpsPerUnit: BigInt(num('MAKER_SKEW_BPS_PER_UNIT', 20)),
  cancelBps: BigInt(num('MAKER_CANCEL_BPS', 200)),
  minSecondsLeft: num('MAKER_MIN_SECONDS_LEFT', 180),
};
const pollMs = num('MAKER_POLL_SECONDS', 30) * 1000;

const key = process.env.MAKER2_PRIVATE_KEY;
if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error('MAKER2_PRIVATE_KEY (0x + 64 hex) is required');
const account = privateKeyToAccount(key as Hex);
const chain = createPublicClient({ chain: hederaTestnet, transport: http(RPC, { retryCount: 3, retryDelay: 1500 }) });
const wallet = createWalletClient({ account, chain: hederaTestnet, transport: http(RPC, { retryCount: 3, retryDelay: 1500 }) });

interface Market {
  address: Address;
  seriesId: string;
  status: string;
  version?: number;
  expiry: number;
  longToken: Address;
  shortToken: Address;
  fairMicros: { long: string; short: string } | null;
}
type Side = 'LONG' | 'SHORT';
interface Live { nonce: bigint; priceMicros: bigint; fairMicros: bigint; validUntil: number; postedAt: number }

const log = (o: Record<string, unknown>) => console.log(JSON.stringify({ at: new Date().toISOString(), agent: 'maker', ...o }));
const get = async <T>(path: string): Promise<T> => {
  const res = await fetch(`${API}${path}`);
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  return (await res.json()) as T;
};
async function send(req: Parameters<typeof wallet.writeContract>[0]) {
  const receipt = await chain.waitForTransactionReceipt({ hash: await wallet.writeContract(req) });
  if (receipt.status !== 'success') throw new Error('transaction reverted');
  return receipt.transactionHash;
}
const balanceOf = (token: Address, who: Address = account.address) =>
  chain.readContract({ address: token, abi: ERC20, functionName: 'balanceOf', args: [who] });

const associated = new Set<string>();
async function ensureAssociated(token: Address) {
  if (associated.has(token)) return;
  try {
    const ok = await chain.readContract({ address: token, abi: HRC719, functionName: 'isAssociated', account: account.address });
    if (!ok) {
      await send({ address: token, abi: HRC719, functionName: 'associate', account, chain: hederaTestnet });
      log({ associated: token });
    }
    associated.add(token);
  } catch (e) {
    log({ warn: 'association not confirmed; associate this account with the token manually if transfers fail', token, error: String(e).slice(0, 120) });
  }
}

async function ensureApproved(token: Address, spender: Address, amount: bigint) {
  const allowance = await chain.readContract({ address: token, abi: ERC20, functionName: 'allowance', args: [account.address, spender] });
  if (allowance >= amount) return;
  await send({ address: token, abi: ERC20, functionName: 'approve', args: [spender, amount], account, chain: hederaTestnet });
}

const live = new Map<string, Live>(); // `${market}:${side}`

async function postQuote(m: Market, side: Side, units: bigint, price: bigint, fair: bigint, now: number) {
  const nonce = BigInt(`0x${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('')}`);
  const validUntil = Math.min(now + cfg.ttlSeconds, m.expiry - 60);
  const message = { side: side === 'LONG' ? 0 : 1, maxUnits: units, unitPriceMicros: price, validUntil: BigInt(validUntil), nonce, taker: ZERO, maker: account.address };
  const signature = await account.signTypedData({
    domain: { name: 'HedgentMarket', version: String(m.version), chainId: 296, verifyingContract: m.address },
    types: QUOTE_TYPES,
    primaryType: 'Quote',
    message,
  });
  const res = await fetch(`${API}/v1/book/${m.address}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ quote: { side, maxUnits: units.toString(), unitPriceMicros: price.toString(), validUntil, nonce: nonce.toString(), taker: ZERO, maker: account.address, signature } }),
  });
  if (res.status !== 201) return log({ market: m.seriesId, side, error: 'book_rejected', status: res.status, detail: await res.text().then((t) => t.slice(0, 200)) });
  live.set(`${m.address}:${side}`, { nonce, priceMicros: price, fairMicros: fair, validUntil, postedAt: now });
  log({ market: m.seriesId, quoted: side, units: units.toString(), priceMicros: price.toString(), fairMicros: fair.toString(), validUntil });
}

const settledDone = new Set<string>();
async function redeemSettled(m: Market) {
  if (settledDone.has(m.address)) return;
  for (const [side, token] of [['LONG', m.longToken], ['SHORT', m.shortToken]] as const) {
    const held = await balanceOf(token);
    if (held === 0n) continue;
    await ensureApproved(token, m.address, held);
    const tx = await send({ address: m.address, abi: ABI, functionName: 'redeem', args: [side === 'LONG' ? 0 : 1, held], account, chain: hederaTestnet });
    log({ market: m.seriesId, redeemed: side, units: held.toString(), tx });
  }
  settledDone.add(m.address);
}

async function step(m: Market) {
  const now = Math.floor(Date.now() / 1000);
  if (m.status === 'settled') return redeemSettled(m);
  if (m.status !== 'open' || (m.version !== 2 && m.version !== 3) || !m.fairMicros || m.expiry - now < cfg.minSecondsLeft) return;

  await Promise.all([ensureAssociated(USDC), ensureAssociated(m.longToken), ensureAssociated(m.shortToken)]);
  let [long, short] = await Promise.all([balanceOf(m.longToken), balanceOf(m.shortToken)]);

  // Inventory: mint pairs with our own USDC, bounded by the cap and by what the wallet holds.
  const room = cfg.inventoryCap - (long > short ? long : short);
  if (long < cfg.quoteUnits || short < cfg.quoteUnits) {
    const usdc = await balanceOf(USDC);
    let pairs = room < cfg.mintPairs ? room : cfg.mintPairs;
    if (BigInt(pairs) * MICROS > usdc) pairs = usdc / MICROS;
    if (pairs > 0n) {
      await ensureApproved(USDC, m.address, pairs * MICROS);
      const tx = await send({ address: m.address, abi: ABI, functionName: 'mintPair', args: [pairs], account, chain: hederaTestnet });
      log({ market: m.seriesId, minted: pairs.toString(), tx });
      [long, short] = await Promise.all([balanceOf(m.longToken), balanceOf(m.shortToken)]);
    } else {
      log({ market: m.seriesId, note: 'no room or no USDC to mint more inventory' });
    }
  }
  // Approve exactly what we hold; the contract pulls claims from us at fill time.
  await Promise.all([ensureApproved(m.longToken, m.address, long), ensureApproved(m.shortToken, m.address, short)]);

  for (const side of ['LONG', 'SHORT'] as const) {
    const held = side === 'LONG' ? long : short;
    const other = side === 'LONG' ? short : long;
    const fair = BigInt(side === 'LONG' ? m.fairMicros.long : m.fairMicros.short);
    const units = held < cfg.quoteUnits ? held : cfg.quoteUnits;
    const slot = `${m.address}:${side}`;
    const prev = live.get(slot);
    if (units === 0n) {
      if (prev && prev.validUntil > now) await cancel(m, prev, side);
      continue;
    }
    const price = askPrice(fair, cfg.spreadBps, held, other, cfg.skewBpsPerUnit);
    const stale = prev !== undefined && prev.fairMicros > 0n
      && (fair > prev.fairMicros ? fair - prev.fairMicros : prev.fairMicros - fair) * 10_000n > prev.fairMicros * cfg.cancelBps;
    const expiring = !prev || prev.validUntil - now < cfg.ttlSeconds / 2;
    if (prev && !expiring && !stale) continue;
    // A quote the market has moved away from is cancelled on-chain so it cannot be hit at the old price.
    if (prev && stale && prev.validUntil > now) await cancel(m, prev, side);
    await postQuote(m, side, units, price, fair, now);
  }
}

async function cancel(m: Market, prev: Live, side: Side) {
  try {
    const tx = await send({ address: m.address, abi: ABI, functionName: 'cancelQuote', args: [prev.nonce], account, chain: hederaTestnet });
    log({ market: m.seriesId, cancelled: side, nonce: prev.nonce.toString(), tx });
  } catch (e) {
    log({ market: m.seriesId, side, warn: 'cancel failed; the old quote stays fillable until it expires', error: String(e).slice(0, 120) });
  }
  live.delete(`${m.address}:${side}`);
}

log({ started: true, address: account.address, api: API, config: { ...cfg, spreadBps: cfg.spreadBps.toString(), quoteUnits: cfg.quoteUnits.toString(), inventoryCap: cfg.inventoryCap.toString(), mintPairs: cfg.mintPairs.toString(), skewBpsPerUnit: cfg.skewBpsPerUnit.toString(), cancelBps: cfg.cancelBps.toString() } });
for (;;) {
  try {
    const { markets } = await get<{ markets: Market[] }>('/v1/markets');
    for (const m of markets.filter((x) => (x.version === 2 || x.version === 3) && (x.status === 'open' || x.status === 'settled'))) {
      try { await step(m); } catch (e) { log({ market: m.seriesId, error: String(e).slice(0, 200) }); }
    }
  } catch (e) {
    log({ error: String(e).slice(0, 200) });
  }
  await new Promise((r) => setTimeout(r, pollMs));
}
