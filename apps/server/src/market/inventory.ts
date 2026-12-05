import type { Address } from 'viem';
import { ERC20_ABI } from '../chain/market.js';
import { rpc } from '../chain/rpc.js';
import type { InventoryReader } from './quote-routes.js';

/** On-chain maker inventory: claims held, capped by what the vault may pull. */
export const chainInventory: InventoryReader = async (claimToken: Address, maker: Address, market: Address) => {
  const [held, allowed] = await Promise.all([
    rpc.readContract({ address: claimToken, abi: ERC20_ABI, functionName: 'balanceOf', args: [maker] }),
    rpc.readContract({ address: claimToken, abi: ERC20_ABI, functionName: 'allowance', args: [maker, market] }),
  ]);
  return held < allowed ? held : allowed;
};
