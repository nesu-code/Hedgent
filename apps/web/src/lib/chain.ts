/** Hedera testnet wiring for browser wallets: chain, collateral, contract ABIs. */
import { parseAbi, type Address } from 'viem';
import { hederaTestnet } from 'viem/chains';

export const CHAIN = hederaTestnet;
export const RPC_URL = 'https://testnet.hashio.io/api';
export const USDC: Address = '0x0000000000000000000000000000000000068cda';
export const HASHSCAN = 'https://hashscan.io/testnet';

export const FAUCETS = {
  hbar: 'https://portal.hedera.com/faucet',
  usdc: 'https://faucet.circle.com/',
} as const;

export const ERC20_ABI = parseAbi([
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);

export const MARKET_ABI = parseAbi([
  'function mintPair(uint256 units)',
  'function fill((uint8 side,uint256 maxUnits,uint256 unitPriceMicros,uint64 validUntil,uint256 nonce,address taker) q, bytes makerSig, uint256 units, uint256 maxTotalMicros)',
  'function redeem(uint8 side, uint256 units)',
]);

/** HedgentMarketV2 and V3 (market.version >= 2; v3 has the identical fill call, and the taker also pays a fee within maxTotalMicros): the fill tuple names the quote's maker, who is paid and delivers the claims. */
export const MARKET_ABI_V2 = parseAbi([
  'function fill((uint8 side,uint256 maxUnits,uint256 unitPriceMicros,uint64 validUntil,uint256 nonce,address taker,address maker) q, bytes makerSig, uint256 units, uint256 maxTotalMicros)',
]);

export const txUrl = (hash: string) => `${HASHSCAN}/transaction/${hash}`;
export const accountUrl = (address: string) => `${HASHSCAN}/account/${address}`;
