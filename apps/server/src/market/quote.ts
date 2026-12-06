/** EIP-712 maker quotes, exactly as HedgentMarket / HedgentMarketV2 hashQuote verify them. */
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { HEDERA_TESTNET_CHAIN_ID, hasOrderBook, type MarketVersion } from '../chain/market.js';
import type { ClaimSide } from './pricing.js';

const V1_FIELDS = [
  { name: 'side', type: 'uint8' },
  { name: 'maxUnits', type: 'uint256' },
  { name: 'unitPriceMicros', type: 'uint256' },
  { name: 'validUntil', type: 'uint64' },
  { name: 'nonce', type: 'uint256' },
  { name: 'taker', type: 'address' },
] as const;

const QUOTE_TYPES = { Quote: V1_FIELDS } as const;
/** v2/v3 append `maker`: the signer is named inside the signed struct. */
export const QUOTE_TYPES_V2 = { Quote: [...V1_FIELDS, { name: 'maker', type: 'address' }] } as const;

export function quoteDomain(market: Address, version: MarketVersion) {
  return {
    name: 'HedgentMarket',
    // The EIP-712 domain version equals the contract version (v3 also signs Observations in it).
    version: String(version) as '1' | '2' | '3',
    chainId: HEDERA_TESTNET_CHAIN_ID,
    verifyingContract: market,
  } as const;
}

export interface QuoteTerms {
  side: ClaimSide;
  maxUnits: bigint;
  unitPriceMicros: bigint;
  validUntil: number;
  nonce: bigint;
  /** v2: the zero address means anyone may fill. */
  taker: Address;
  /** v2 only: must be the signing account. */
  maker?: Address;
}

/** JSON shape shared by the quote CLI, POST /v1/quotes and `market hedge` quote files. */
export interface SignedQuoteJson {
  side: ClaimSide;
  maxUnits: string;
  unitPriceMicros: string;
  validUntil: number;
  nonce: string;
  taker: Address;
  /** Present on v2 quotes only. */
  maker?: Address;
  signature: Hex;
}

export async function signQuote(
  makerKey: Hex,
  market: Address,
  q: QuoteTerms,
  version: MarketVersion = 1,
): Promise<SignedQuoteJson> {
  const account = privateKeyToAccount(makerKey);
  const fields = {
    side: q.side === 'LONG' ? 0 : 1,
    maxUnits: q.maxUnits,
    unitPriceMicros: q.unitPriceMicros,
    validUntil: BigInt(q.validUntil),
    nonce: q.nonce,
    taker: q.taker,
  };
  let signature: Hex;
  if (hasOrderBook(version)) {
    if (q.maker && q.maker.toLowerCase() !== account.address.toLowerCase()) {
      throw new Error('v2 quote maker must be the signing account');
    }
    signature = await account.signTypedData({
      domain: quoteDomain(market, version),
      types: QUOTE_TYPES_V2,
      primaryType: 'Quote',
      message: { ...fields, maker: account.address },
    });
  } else {
    signature = await account.signTypedData({
      domain: quoteDomain(market, 1),
      types: QUOTE_TYPES,
      primaryType: 'Quote',
      message: fields,
    });
  }
  return {
    side: q.side,
    maxUnits: q.maxUnits.toString(),
    unitPriceMicros: q.unitPriceMicros.toString(),
    validUntil: q.validUntil,
    nonce: q.nonce.toString(),
    taker: q.taker,
    ...(hasOrderBook(version) ? { maker: account.address } : {}),
    signature,
  };
}
