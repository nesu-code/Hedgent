/**
 * HedgentMarket chain seam: ABI surface, config validation, quote
 * verification and inventory reads. No signing happens at import time and
 * nothing here ever auto-approves — ERC20 approvals are explicit manual
 * operator preparation, outside this module.
 *
 * Network: Hedera testnet (chain id 296) via the fixed public Hashio relay.
 * `eth_chainId` is checked before any signing or write path.
 */
import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  recoverAddress,
  keccak256,
  encodeFunctionData,
  type Address,
  type Hex,
} from 'viem';
import { hederaTestnet } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';
import { EVM_ADDRESS_RE, INT64_MAX, isRecord } from '../lib/guards.js';
import { MIRROR_API } from './explorer.js';

export const HEDERA_TESTNET_CHAIN_ID = 296;
export const HASHIO_RPC_URL = 'https://testnet.hashio.io/api';
export const EXPECTED_COLLATERAL_EVM = '0x0000000000000000000000000000000000068cda';
export const HEDGENT_MARKET_ABI = parseAbi([
  'function collateral() view returns (address)',
  'function maker() view returns (address)',
  'function publisher() view returns (address)',
  'function expiry() view returns (uint64)',
  'function settlementDeadline() view returns (uint64)',
  'function lowerE6() view returns (uint256)',
  'function upperE6() view returns (uint256)',
  'function claimsInitialized() view returns (bool)',
  'function longToken() view returns (address)',
  'function shortToken() view returns (address)',
  'function makerNonces(uint256 nonce) view returns (bool)',
  'function settled() view returns (bool)',
  'function hashQuote((uint8 side,uint256 maxUnits,uint256 unitPriceMicros,uint64 validUntil,uint256 nonce,address taker) q) view returns (bytes32)',
  'function fill((uint8 side,uint256 maxUnits,uint256 unitPriceMicros,uint64 validUntil,uint256 nonce,address taker) q, bytes makerSig, uint256 units, uint256 maxTotalMicros)',
  'function settle(uint256 indexE6, uint64 observedAt, bytes32 evidenceHash)',
  'function redeem(uint8 side, uint256 units)',
  'function payouts() view returns (uint256 longPayoutMicros, uint256 shortPayoutMicros)',
  'event TradeFilled(address indexed taker, address indexed maker, uint256 indexed nonce, uint8 side, uint256 units, uint256 totalMicros)',
  'event Settled(uint256 indexE6, uint64 observedAt, bytes32 evidenceHash, uint256 longMicros, uint256 shortMicros)',
  'event Redeemed(address indexed account, uint8 side, uint256 units, uint256 payoutMicros)',
]);

/** HedgentMarketV2: permissionless makers. The quote struct carries `maker`, nonces are per maker,
 * and there is no single `maker()`. TradeFilled is byte-identical to v1, so events decode with either ABI. */
export const HEDGENT_MARKET_V2_ABI = parseAbi([
  'function collateral() view returns (address)',
  'function publisher() view returns (address)',
  'function expiry() view returns (uint64)',
  'function settlementDeadline() view returns (uint64)',
  'function lowerE6() view returns (uint256)',
  'function upperE6() view returns (uint256)',
  'function claimsInitialized() view returns (bool)',
  'function longToken() view returns (address)',
  'function shortToken() view returns (address)',
  'function makerNonces(address maker, uint256 nonce) view returns (bool)',
  'function settled() view returns (bool)',
  'function mintPair(uint256 units)',
  'function cancelQuote(uint256 nonce)',
  'function hashQuote((uint8 side,uint256 maxUnits,uint256 unitPriceMicros,uint64 validUntil,uint256 nonce,address taker,address maker) q) view returns (bytes32)',
  'function fill((uint8 side,uint256 maxUnits,uint256 unitPriceMicros,uint64 validUntil,uint256 nonce,address taker,address maker) q, bytes makerSig, uint256 units, uint256 maxTotalMicros)',
  'function settle(uint256 indexE6, uint64 observedAt, bytes32 evidenceHash)',
  'function redeem(uint8 side, uint256 units)',
  'function payouts() view returns (uint256 longPayoutMicros, uint256 shortPayoutMicros)',
  'event TradeFilled(address indexed taker, address indexed maker, uint256 indexed nonce, uint8 side, uint256 units, uint256 totalMicros)',
  'event Settled(uint256 indexE6, uint64 observedAt, bytes32 evidenceHash, uint256 longMicros, uint256 shortMicros)',
  'event Redeemed(address indexed account, uint8 side, uint256 units, uint256 payoutMicros)',
]);

/** HedgentMarketV3: V2's order book plus an M-of-N publisher quorum with permissionless relaying,
 * `voidMarket()` after a missed deadline, and a taker fee on fills. There is no `publisher()`;
 * the quote and observation EIP-712 domain version is "3". */
export const HEDGENT_MARKET_V3_ABI = parseAbi([
  'function collateral() view returns (address)',
  'function expiry() view returns (uint64)',
  'function settlementDeadline() view returns (uint64)',
  'function lowerE6() view returns (uint256)',
  'function upperE6() view returns (uint256)',
  'function claimsInitialized() view returns (bool)',
  'function longToken() view returns (address)',
  'function shortToken() view returns (address)',
  'function makerNonces(address maker, uint256 nonce) view returns (bool)',
  'function settled() view returns (bool)',
  'function voided() view returns (bool)',
  'function threshold() view returns (uint8)',
  'function feeBps() view returns (uint16)',
  'function feeRecipient() view returns (address)',
  'function publishers() view returns (address[])',
  'function isPublisher(address) view returns (bool)',
  'function mintPair(uint256 units)',
  'function cancelQuote(uint256 nonce)',
  'function hashQuote((uint8 side,uint256 maxUnits,uint256 unitPriceMicros,uint64 validUntil,uint256 nonce,address taker,address maker) q) view returns (bytes32)',
  'function hashObservation(uint256 indexE6, uint64 observedAt, bytes32 evidenceHash) view returns (bytes32)',
  'function fill((uint8 side,uint256 maxUnits,uint256 unitPriceMicros,uint64 validUntil,uint256 nonce,address taker,address maker) q, bytes makerSig, uint256 units, uint256 maxTotalMicros)',
  'function settle(uint256 indexE6, uint64 observedAt, bytes32 evidenceHash, bytes[] signatures)',
  'function voidMarket()',
  'function redeem(uint8 side, uint256 units)',
  'function payouts() view returns (uint256 longPayoutMicros, uint256 shortPayoutMicros)',
  'event TradeFilled(address indexed taker, address indexed maker, uint256 indexed nonce, uint8 side, uint256 units, uint256 totalMicros, uint256 feeMicros)',
  'event Settled(uint256 indexE6, uint64 observedAt, bytes32 evidenceHash, uint256 longMicros, uint256 shortMicros)',
  'event Voided(uint256 longMicros, uint256 shortMicros)',
  'event Redeemed(address indexed account, uint8 side, uint256 units, uint256 payoutMicros)',
]);

export type MarketVersion = 1 | 2 | 3;
/** v2 and v3 share the permissionless order book (quotes name their maker). */
export const hasOrderBook = (version: MarketVersion | undefined): boolean => version === 2 || version === 3;

export const FEE_BPS_DENOMINATOR = 10_000n;
/** Fee on a fill, exactly as the contract computes it: ceil(totalMicros * feeBps / 10000). */
export function feeMicrosFor(totalMicros: bigint, feeBps: number | bigint): bigint {
  const bps = BigInt(feeBps);
  return (totalMicros * bps + FEE_BPS_DENOMINATOR - 1n) / FEE_BPS_DENOMINATOR;
}
export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as Address;

export const ERC20_ABI = parseAbi([
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);

export function publicClient() {
  return createPublicClient({
    chain: hederaTestnet,
    transport: http(HASHIO_RPC_URL, { retryCount: 0, timeout: 15_000 }),
  });
}

export async function requireTestnet(client: { getChainId(): Promise<number> }): Promise<void> {
  const chainId = await client.getChainId();
  if (chainId !== HEDERA_TESTNET_CHAIN_ID) {
    throw new Error(`wrong chain: expected ${HEDERA_TESTNET_CHAIN_ID}, got ${chainId}`);
  }
}

export function parseMarketAddress(env: NodeJS.ProcessEnv): Address {
  const value = env.HEDGENT_MARKET_ADDRESS ?? '';
  if (!EVM_ADDRESS_RE.test(value)) throw new Error('HEDGENT_MARKET_ADDRESS must be an EVM address');
  return value as Address;
}

export interface OnchainMarketConfig {
  collateral: Address;
  maker: Address;
  publisher: Address;
  expiry: bigint;
  settlementDeadline: bigint;
  lowerE6: bigint;
  upperE6: bigint;
  claimsInitialized: boolean;
  longToken: Address;
  shortToken: Address;
  settled: boolean;
  /** v3 only: the quorum, fee and fee recipient frozen in the constructor. */
  publishers?: Address[];
  threshold?: number;
  feeBps?: number;
  feeRecipient?: Address;
  /** v3 only: whether `voidMarket()` ran. */
  voided?: boolean;
  /** Contract version. v2 has no single maker: `maker` is the zero address and each quote names its own. */
  version: MarketVersion;
}

export async function readMarketConfig(
  client: ReturnType<typeof publicClient>,
  market: Address,
  version: MarketVersion = 1
): Promise<OnchainMarketConfig> {
  // The shared view functions have identical signatures in both versions.
  const [collateral, maker, publisher, expiry, settlementDeadline, lowerE6, upperE6, claimsInitialized, settled] =
    await Promise.all([
      client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'collateral' }),
      hasOrderBook(version)
        ? Promise.resolve(ZERO_ADDRESS)
        : client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'maker' }),
      version === 3
        ? Promise.resolve(ZERO_ADDRESS)
        : client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'publisher' }),
      client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'expiry' }),
      client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'settlementDeadline' }),
      client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'lowerE6' }),
      client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'upperE6' }),
      client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'claimsInitialized' }),
      client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'settled' }),
    ]);
  let longToken = '0x0000000000000000000000000000000000000000' as Address;
  let shortToken = longToken;
  if (claimsInitialized) {
    [longToken, shortToken] = await Promise.all([
      client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'longToken' }),
      client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'shortToken' }),
    ]);
  }
  let quorum: Pick<OnchainMarketConfig, 'publishers' | 'threshold' | 'feeBps' | 'feeRecipient' | 'voided'> = {};
  if (version === 3) {
    const read = <N extends 'publishers' | 'threshold' | 'feeBps' | 'feeRecipient' | 'voided'>(functionName: N) =>
      client.readContract({ address: market, abi: HEDGENT_MARKET_V3_ABI, functionName });
    const [publishers, threshold, feeBps, feeRecipient, voided] = await Promise.all([
      read('publishers'), read('threshold'), read('feeBps'), read('feeRecipient'), read('voided'),
    ]);
    quorum = { publishers: [...publishers], threshold: Number(threshold), feeBps: Number(feeBps), feeRecipient, voided };
  }
  return {
    ...quorum,
    collateral,
    maker,
    publisher,
    expiry,
    settlementDeadline,
    lowerE6,
    upperE6,
    claimsInitialized,
    longToken,
    shortToken,
    settled,
    version,
  };
}

/** Validate the on-chain market matches the frozen manifest band/expiry and
 * the expected testnet USDC collateral. Throws on any mismatch. */
export function assertMarketMatchesManifest(
  config: OnchainMarketConfig,
  manifest: { lowerE6: string; upperE6: string; expiry: number }
): void {
  if (config.collateral.toLowerCase() !== EXPECTED_COLLATERAL_EVM) {
    throw new Error('market collateral is not the expected testnet USDC');
  }
  if (!config.claimsInitialized) throw new Error('market claims not initialized');
  if (config.lowerE6.toString() !== manifest.lowerE6) throw new Error('market lowerE6 does not match frozen manifest');
  if (config.upperE6.toString() !== manifest.upperE6) throw new Error('market upperE6 does not match frozen manifest');
  if (Number(config.expiry) !== manifest.expiry) throw new Error('market expiry does not match frozen manifest');
  if (!(config.expiry <= config.settlementDeadline)) {
    throw new Error('market expiry must not exceed settlement deadline');
  }
}

const PRIVATE_KEY_RE = /^0x[0-9a-f]{64}$/;

export function parsePrivateKey(env: NodeJS.ProcessEnv, key: 'HEDGER_PRIVATE_KEY' | 'PUBLISHER_PRIVATE_KEY' | 'RELAYER_PRIVATE_KEY'): Hex {
  const value = env[key] ?? '';
  if (!PRIVATE_KEY_RE.test(value.toLowerCase()) || value !== value.toLowerCase()) {
    throw new Error(`${key} must be a raw lowercase 0x-prefixed 32-byte hex key`);
  }
  return value as Hex;
}

/** Gas-only account for v3 relaying: RELAYER_PRIVATE_KEY when set, otherwise PUBLISHER_PRIVATE_KEY. It carries no authority. */
export function parseRelayerKey(env: NodeJS.ProcessEnv): Hex {
  return parsePrivateKey(env, env.RELAYER_PRIVATE_KEY?.trim() ? 'RELAYER_PRIVATE_KEY' : 'PUBLISHER_PRIVATE_KEY');
}

/** Verify the mirror-node account detail evm_address matches the signer's
 * derived address before any signing path is used. This binds the ECDSA key
 * to the expected Hedera account (the same account as the x402 payer). */
export async function verifySignerAccount(
  accountId: string,
  signerAddress: Address,
  fetcher: typeof fetch = fetch
): Promise<void> {
  const response = await fetcher(`${MIRROR_API}/accounts/${encodeURIComponent(accountId)}`, {
    signal: AbortSignal.timeout(5_000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error(`mirror account lookup failed: HTTP ${response.status}`);
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null) throw new Error('mirror account response malformed');
  const evmAddress = (body as Record<string, unknown>).evm_address;
  if (typeof evmAddress !== 'string' || evmAddress.toLowerCase() !== signerAddress.toLowerCase()) {
    throw new Error(`signer address does not match mirror evm_address for account ${accountId}`);
  }
}

export interface SignedQuote {
  side: 'LONG' | 'SHORT';
  maxUnits: bigint;
  unitPriceMicros: bigint;
  validUntil: number;
  nonce: bigint;
  taker: Address;
  /** v2 only: the account whose signature and inventory back this quote. */
  maker?: Address;
  signature: Hex;
}

const INT_STRING_RE = /^(0|[1-9]\d*)$/;
const SIGNATURE_RE = /^0x[0-9a-f]{130}$/;
const UINT256_MAX = (1n << 256n) - 1n;

function parseBigintField(value: unknown, name: string): bigint {
  if (typeof value !== 'string' || !INT_STRING_RE.test(value)) {
    throw new TypeError(`${name} must be a canonical integer string`);
  }
  return BigInt(value);
}

const QUOTE_KEYS = ['side', 'maxUnits', 'unitPriceMicros', 'validUntil', 'nonce', 'taker', 'signature'] as const;
const QUOTE_KEYS_V2 = ['side', 'maxUnits', 'unitPriceMicros', 'validUntil', 'nonce', 'taker', 'maker', 'signature'] as const;

export function parseQuotes(value: unknown, version: MarketVersion = 1): SignedQuote[] {
  const book = hasOrderBook(version);
  const allowed: readonly string[] = book ? QUOTE_KEYS_V2 : QUOTE_KEYS;
  if (!Array.isArray(value)) throw new TypeError('quotes file must be a JSON array');
  if (value.length < 1 || value.length > 2) throw new TypeError('exactly 1 or 2 quotes required');
  const quotes = value.map((entry, index): SignedQuote => {
    if (!isRecord(entry)) throw new TypeError(`quote ${index} must be an object`);
    const keys = Object.keys(entry);
    const extra = keys.filter((k) => !allowed.includes(k));
    if (extra.length > 0 || keys.length !== allowed.length) {
      throw new TypeError(`quote ${index} must contain exactly the signed quote fields`);
    }
    if (entry.side !== 'LONG' && entry.side !== 'SHORT') throw new TypeError(`quote ${index} side invalid`);
    const maxUnits = parseBigintField(entry.maxUnits, `quote ${index} maxUnits`);
    if (maxUnits <= 0n || maxUnits > INT64_MAX) throw new TypeError(`quote ${index} maxUnits out of range`);
    const unitPriceMicros = parseBigintField(entry.unitPriceMicros, `quote ${index} unitPriceMicros`);
    if (unitPriceMicros <= 0n || unitPriceMicros > 1_000_000n) {
      throw new TypeError(`quote ${index} unitPriceMicros must be within 1..1000000`);
    }
    if (typeof entry.validUntil !== 'number' || !Number.isSafeInteger(entry.validUntil) || entry.validUntil <= 0) {
      throw new TypeError(`quote ${index} validUntil must be a positive safe integer`);
    }
    const nonce = parseBigintField(entry.nonce, `quote ${index} nonce`);
    if (nonce < 0n || nonce > UINT256_MAX) throw new TypeError(`quote ${index} nonce out of uint256 range`);
    if (typeof entry.taker !== 'string' || !EVM_ADDRESS_RE.test(entry.taker)) {
      throw new TypeError(`quote ${index} taker must be an EVM address`);
    }
    if (book && (typeof entry.maker !== 'string' || !EVM_ADDRESS_RE.test(entry.maker))) {
      throw new TypeError(`quote ${index} maker must be an EVM address`);
    }
    if (typeof entry.signature !== 'string' || !SIGNATURE_RE.test(entry.signature)) {
      throw new TypeError(`quote ${index} signature must be 65-byte lowercase hex`);
    }
    return {
      side: entry.side,
      maxUnits,
      unitPriceMicros,
      validUntil: entry.validUntil,
      nonce,
      taker: entry.taker as Address,
      ...(book ? { maker: entry.maker as Address } : {}),
      signature: entry.signature as Hex,
    };
  });
  const sides = new Set(quotes.map((q) => q.side));
  // v2 nonces are per maker: two makers may legitimately use the same number.
  const nonces = new Set(quotes.map((q) => (book ? `${q.maker!.toLowerCase()}:${q.nonce}` : q.nonce.toString())));
  if (sides.size !== quotes.length) throw new TypeError('quote sides must be distinct');
  if (nonces.size !== quotes.length) throw new TypeError('quote nonces must be distinct');
  return quotes;
}

export interface VerifiedQuote {
  quote: SignedQuote;
  makerClaims: bigint; // min(maker balance, maker allowance) of the quoted claim token
  takerCollateral: bigint; // min(hedger balance, hedger allowance) of collateral
}

type QuoteTupleV2 = ReturnType<typeof quoteTuple> & { maker: Address };

/** The EIP-712 struct exactly as the given contract version hashes and fills it. */
export function quoteTuple(quote: SignedQuote, version: MarketVersion) {
  const base = {
    side: quote.side === 'LONG' ? 0 : 1,
    maxUnits: quote.maxUnits,
    unitPriceMicros: quote.unitPriceMicros,
    validUntil: BigInt(quote.validUntil),
    nonce: quote.nonce,
    taker: quote.taker,
  };
  if (version === 1) return base;
  if (!quote.maker) throw new Error('v2/v3 quote requires a maker');
  return { ...base, maker: quote.maker };
}

/** Calldata for `fill` on the right contract version. */
export function encodeFill(version: MarketVersion, quote: SignedQuote, units: bigint, maxTotalMicros: bigint): Hex {
  if (version === 3) {
    return encodeFunctionData({
      abi: HEDGENT_MARKET_V3_ABI,
      functionName: 'fill',
      args: [quoteTuple(quote, 3) as QuoteTupleV2, quote.signature, units, maxTotalMicros],
    });
  }
  if (version === 2) {
    return encodeFunctionData({
      abi: HEDGENT_MARKET_V2_ABI,
      functionName: 'fill',
      args: [quoteTuple(quote, 2) as QuoteTupleV2, quote.signature, units, maxTotalMicros],
    });
  }
  return encodeFunctionData({
    abi: HEDGENT_MARKET_ABI,
    functionName: 'fill',
    args: [quoteTuple(quote, 1), quote.signature, units, maxTotalMicros],
  });
}

/** Fully verify one signed quote against the live chain state: exact contract
 * hash, recovered maker signature, taker binding, nonce unused, deadline, and
 * both-sided inventory (no approvals are ever created here). v1 quotes must
 * recover to the contract's single maker; v2 quotes to the maker they name. */
export async function verifyQuote(
  client: ReturnType<typeof publicClient>,
  market: Address,
  config: OnchainMarketConfig,
  quote: SignedQuote,
  hedger: Address,
  now: number
): Promise<VerifiedQuote> {
  if (config.settled) throw new Error('market already settled');
  if (now >= Number(config.expiry)) throw new Error('market expired');
  const v2 = hasOrderBook(config.version);
  const wildcard = v2 && quote.taker.toLowerCase() === ZERO_ADDRESS;
  if (!wildcard && quote.taker.toLowerCase() !== hedger.toLowerCase()) {
    throw new Error(`quote taker is not the configured hedger`);
  }
  if (quote.validUntil <= now) throw new Error('quote expired');

  const maker = v2 ? quote.maker : config.maker;
  if (!maker || maker.toLowerCase() === ZERO_ADDRESS) throw new Error('quote maker missing');
  if (maker.toLowerCase() === hedger.toLowerCase()) throw new Error('quote maker is the taker');

  const digest = config.version === 3
    ? await client.readContract({
        address: market,
        abi: HEDGENT_MARKET_V3_ABI,
        functionName: 'hashQuote',
        args: [quoteTuple(quote, 3) as QuoteTupleV2],
      })
    : v2
    ? await client.readContract({
        address: market,
        abi: HEDGENT_MARKET_V2_ABI,
        functionName: 'hashQuote',
        args: [quoteTuple(quote, 2) as QuoteTupleV2],
      })
    : await client.readContract({
        address: market,
        abi: HEDGENT_MARKET_ABI,
        functionName: 'hashQuote',
        args: [quoteTuple(quote, 1)],
      });
  const recovered = await recoverAddress({ hash: digest, signature: quote.signature });
  if (recovered.toLowerCase() !== maker.toLowerCase()) {
    throw new Error('quote signature does not recover to the quote maker');
  }

  const nonceUsed = v2
    ? await client.readContract({ address: market, abi: config.version === 3 ? HEDGENT_MARKET_V3_ABI : HEDGENT_MARKET_V2_ABI, functionName: 'makerNonces', args: [maker, quote.nonce] })
    : await client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'makerNonces', args: [quote.nonce] });
  if (nonceUsed) throw new Error('quote nonce already consumed or cancelled');

  const claimToken = quote.side === 'LONG' ? config.longToken : config.shortToken;
  const [makerBalance, makerAllowance, takerBalance, takerAllowance] = await Promise.all([
    client.readContract({ address: claimToken, abi: ERC20_ABI, functionName: 'balanceOf', args: [maker] }),
    client.readContract({ address: claimToken, abi: ERC20_ABI, functionName: 'allowance', args: [maker, market] }),
    client.readContract({ address: config.collateral, abi: ERC20_ABI, functionName: 'balanceOf', args: [hedger] }),
    client.readContract({ address: config.collateral, abi: ERC20_ABI, functionName: 'allowance', args: [hedger, market] }),
  ]);
  const min = (a: bigint, b: bigint) => (a < b ? a : b);
  return {
    quote,
    makerClaims: min(makerBalance, makerAllowance),
    takerCollateral: min(takerBalance, takerAllowance),
  };
}

export function walletForKey(key: Hex) {
  const account = privateKeyToAccount(key);
  const wallet = createWalletClient({
    account,
    chain: hederaTestnet,
    transport: http(HASHIO_RPC_URL, { retryCount: 0, timeout: 15_000 }),
  });
  return { account, wallet };
}

export { keccak256 };
export type { Address, Hex };
