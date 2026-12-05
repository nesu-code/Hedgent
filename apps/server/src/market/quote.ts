/** EIP-712 maker quotes, exactly as HedgentMarket.hashQuote verifies them. */
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { HEDERA_TESTNET_CHAIN_ID } from '../chain/market.js';
import type { ClaimSide } from './pricing.js';

const QUOTE_TYPES = {
  Quote: [
    { name: 'side', type: 'uint8' },
    { name: 'maxUnits', type: 'uint256' },
    { name: 'unitPriceMicros', type: 'uint256' },
    { name: 'validUntil', type: 'uint64' },
    { name: 'nonce', type: 'uint256' },
    { name: 'taker', type: 'address' },
  ],
} as const;

export interface QuoteTerms {
  side: ClaimSide;
  maxUnits: bigint;
  unitPriceMicros: bigint;
  validUntil: number;
  nonce: bigint;
  taker: Address;
}

/** JSON shape shared by the quote CLI, POST /v1/quotes and `market hedge` quote files. */
export interface SignedQuoteJson {
  side: ClaimSide;
  maxUnits: string;
  unitPriceMicros: string;
  validUntil: number;
  nonce: string;
  taker: Address;
  signature: Hex;
}

export async function signQuote(makerKey: Hex, market: Address, q: QuoteTerms): Promise<SignedQuoteJson> {
  const signature = await privateKeyToAccount(makerKey).signTypedData({
    domain: { name: 'HedgentMarket', version: '1', chainId: HEDERA_TESTNET_CHAIN_ID, verifyingContract: market },
    types: QUOTE_TYPES,
    primaryType: 'Quote',
    message: {
      side: q.side === 'LONG' ? 0 : 1,
      maxUnits: q.maxUnits,
      unitPriceMicros: q.unitPriceMicros,
      validUntil: BigInt(q.validUntil),
      nonce: q.nonce,
      taker: q.taker,
    },
  });
  return {
    side: q.side,
    maxUnits: q.maxUnits.toString(),
    unitPriceMicros: q.unitPriceMicros.toString(),
    validUntil: q.validUntil,
    nonce: q.nonce.toString(),
    taker: q.taker,
    signature,
  };
}
