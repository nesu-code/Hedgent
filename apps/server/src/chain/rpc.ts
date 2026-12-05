/**
 * Retrying Hashio clients for scripts and the public trading API. Hashio drops
 * requests now and then; resending the same signed raw transaction is
 * idempotent (same hash), so transport retries are safe. The reconciling
 * operator CLIs keep their zero-retry client in chain/market.ts.
 */
import { createPublicClient, createWalletClient, http, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';
import { HASHIO_RPC_URL } from './market.js';

const transport = () => http(HASHIO_RPC_URL, { retryCount: 4, retryDelay: 1500, timeout: 30_000 });

export const rpc = createPublicClient({ chain: hederaTestnet, transport: transport() });

export function signer(key: Hex) {
  const account = privateKeyToAccount(key);
  return { account, wallet: createWalletClient({ account, chain: hederaTestnet, transport: transport() }) };
}

export type Signer = ReturnType<typeof signer>;

/** Send one contract write and wait for a successful receipt. */
export async function write(who: Signer, req: {
  address: Hex;
  abi: readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
}): Promise<Hex> {
  const hash = await who.wallet.writeContract({ ...req, account: who.account, chain: who.wallet.chain } as never);
  const receipt = await rpc.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (receipt.status !== 'success') throw new Error(`${req.functionName} reverted (${hash})`);
  return hash;
}

export async function chainNow(): Promise<number> {
  return Number((await rpc.getBlock()).timestamp);
}
