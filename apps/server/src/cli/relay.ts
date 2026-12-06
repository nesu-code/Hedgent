/**
 * Permissionless relayer for a HedgentMarketV3 market. ANY account can run it:
 * the account only pays gas, the authority is the publisher quorum's signatures
 * (settle) or the passed settlement deadline (void).
 *
 *   pnpm --filter @hedgent/server relay <market> [--api https://<server>] [--dry-run]
 *
 * With --api (or HEDGENT_API) the settlement data comes from GET /v1/settlement/<market>;
 * otherwise from the local operator database. Gas key: RELAYER_PRIVATE_KEY, else PUBLISHER_PRIVATE_KEY.
 * The call is simulated first and nothing is sent if it would revert.
 */
import { Hono } from 'hono';
import { isHex, type Address, type Hex } from 'viem';
import { HEDGENT_MARKET_V3_ABI, parseRelayerKey, publicClient, requireTestnet, walletForKey } from '../chain/market.js';
import { EVM_ADDRESS_RE, isRecord } from '../lib/guards.js';
import { registerSettlementRoutes } from '../market/settlement-routes.js';
import { fail, openOperatorDb } from './common.js';

export interface RelayPlan {
  action: 'settle' | 'void' | 'none';
  reason: string;
  to?: Address;
  calldata?: Hex;
}

/** Turn a /v1/settlement response into the one call worth sending (pure, so it is testable). */
export function planRelay(market: string, body: unknown): RelayPlan {
  if (!isRecord(body)) return { action: 'none', reason: 'unreadable settlement response' };
  if (typeof body.error === 'string') return { action: 'none', reason: body.error };
  if (typeof body.market !== 'string' || body.market.toLowerCase() !== market.toLowerCase()) {
    return { action: 'none', reason: 'settlement response is for a different market' };
  }
  const pick = (key: 'settle' | 'void'): RelayPlan | null => {
    const v = body[key];
    if (!isRecord(v) || typeof v.calldata !== 'string' || !isHex(v.calldata) || typeof v.to !== 'string') return null;
    if (v.to.toLowerCase() !== market.toLowerCase()) return null;
    if (key === 'void' && v.available !== true) return null;
    return { action: key, reason: key === 'settle' ? 'quorum signatures collected' : 'settlement deadline passed unsettled', to: v.to as Address, calldata: v.calldata };
  };
  return pick('settle') ?? pick('void') ?? { action: 'none', reason: `nothing to relay yet (phase ${String(body.phase)})` };
}

async function loadSettlement(market: string, api: string | undefined): Promise<unknown> {
  if (api) {
    const res = await fetch(`${api.replace(/\/$/, '')}/v1/settlement/${market}`, { signal: AbortSignal.timeout(15_000) });
    return res.json();
  }
  const app = new Hono();
  registerSettlementRoutes(app, openOperatorDb(process.env));
  return (await app.request(`/v1/settlement/${market}`)).json();
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const market = args.find((a) => !a.startsWith('--') && EVM_ADDRESS_RE.test(a));
  if (!market) fail('usage: relay <market address> [--api <url>] [--dry-run]');
  const apiIdx = args.indexOf('--api');
  const api = apiIdx === -1 ? process.env.HEDGENT_API : args[apiIdx + 1];
  const dryRun = args.includes('--dry-run');

  const plan = planRelay(market!, await loadSettlement(market!, api));
  if (plan.action === 'none') {
    console.log(JSON.stringify({ market, relayed: false, reason: plan.reason }));
    return;
  }

  const client = publicClient();
  await requireTestnet(client);
  const onchainSettled = await client.readContract({ address: market as Address, abi: HEDGENT_MARKET_V3_ABI, functionName: 'settled' });
  if (onchainSettled) {
    console.log(JSON.stringify({ market, relayed: false, reason: 'already settled on-chain' }));
    return;
  }
  const { account, wallet } = walletForKey(parseRelayerKey(process.env));
  try {
    await client.call({ account: account.address, to: plan.to!, data: plan.calldata! });
  } catch {
    fail(`${plan.action} simulation failed; nothing sent`);
  }
  if (dryRun) {
    console.log(JSON.stringify({ market, relayed: false, dryRun: true, action: plan.action, relayer: account.address }));
    return;
  }
  const txHash = await wallet.sendTransaction({ to: plan.to!, data: plan.calldata!, chain: wallet.chain, account });
  const receipt = await client.waitForTransactionReceipt({ hash: txHash, timeout: 90_000 });
  console.log(JSON.stringify({ market, relayed: receipt.status === 'success', action: plan.action, relayer: account.address, txHash }));
  if (receipt.status !== 'success') process.exit(1);
}

// Import-safe for tests: only run as a CLI.
if (process.argv[1]?.endsWith('relay.ts')) {
  main().catch(() => fail('unexpected internal error'));
}
