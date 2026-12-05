/**
 * Private maker quote-prep CLI: sign one EIP-712 taker-bound quote.
 *
 *   tsx src/cli/quote.ts LONG|SHORT <maxUnits> <unitPriceMicros> <validUntil> <nonce> <taker>
 *
 * Prints a one-element JSON array to stdout, ready to merge into a quotes file
 * for `market hedge`. Never creates approvals or moves funds — maker claim
 * approval and collateral preparation are explicit manual steps documented in
 * contracts/README.md.
 */
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  HEDGENT_MARKET_ABI,
  HEDERA_TESTNET_CHAIN_ID,
  parseMarketAddress,
  parseQuotes,
  publicClient,
  readMarketConfig,
  requireTestnet,
} from '../chain/market.js';

function fail(message: string): never {
  console.error(`quote: ${message}`);
  process.exit(1);
}

const INT_RE = /^(0|[1-9]\d*)$/;
const EVM_RE = /^0x[0-9a-fA-F]{40}$/;
const INT64_MAX = 9_223_372_036_854_775_807n;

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

async function main(): Promise<void> {
  const [sideRaw, maxUnitsRaw, priceRaw, validUntilRaw, nonceRaw, takerRaw] = process.argv.slice(2);
  if (!sideRaw || !maxUnitsRaw || !priceRaw || !validUntilRaw || !nonceRaw || !takerRaw) {
    fail('usage: quote LONG|SHORT <maxUnits> <unitPriceMicros> <validUntil> <nonce> <taker>');
  }
  if (sideRaw !== 'LONG' && sideRaw !== 'SHORT') fail('side must be LONG or SHORT');
  for (const [name, raw] of [
    ['maxUnits', maxUnitsRaw],
    ['unitPriceMicros', priceRaw],
    ['validUntil', validUntilRaw],
    ['nonce', nonceRaw],
  ] as const) {
    if (!INT_RE.test(raw)) fail(`${name} must be a canonical integer`);
  }
  if (!EVM_RE.test(takerRaw)) fail('taker must be an EVM address');

  const maxUnits = BigInt(maxUnitsRaw);
  if (maxUnits <= 0n || maxUnits > INT64_MAX) fail('maxUnits out of range');
  const unitPriceMicros = BigInt(priceRaw);
  if (unitPriceMicros <= 0n || unitPriceMicros > 1_000_000n) fail('unitPriceMicros must be within 1..1000000');
  const validUntil = Number(validUntilRaw);
  if (!Number.isSafeInteger(validUntil) || validUntil <= 0) fail('validUntil must be a positive safe integer');
  const nonce = BigInt(nonceRaw);

  const env = process.env;
  const keyRaw = env.MAKER_PRIVATE_KEY ?? '';
  if (!/^0x[0-9a-f]{64}$/.test(keyRaw)) fail('MAKER_PRIVATE_KEY must be raw lowercase 0x + 64 hex');
  const market = parseMarketAddress(env);

  const client = publicClient();
  await requireTestnet(client);
  const config = await readMarketConfig(client, market);
  if (!config.claimsInitialized) fail('market claims not initialized');

  const account = privateKeyToAccount(keyRaw as Hex);
  if (account.address.toLowerCase() !== config.maker.toLowerCase()) {
    fail('MAKER_PRIVATE_KEY does not match the contract maker');
  }

  const block = await client.getBlock();
  const chainTime = Number(block.timestamp);
  if (chainTime >= Number(config.expiry)) fail('market expired');
  if (validUntil <= chainTime) fail('validUntil must be in the future');
  if (validUntil >= Number(config.expiry)) fail('validUntil must precede market expiry');

  const nonceUsed = await client.readContract({
    address: market,
    abi: HEDGENT_MARKET_ABI,
    functionName: 'makerNonces',
    args: [nonce],
  });
  if (nonceUsed) fail('nonce already consumed or cancelled on-chain');

  const tuple = {
    side: sideRaw === 'LONG' ? 0 : 1,
    maxUnits,
    unitPriceMicros,
    validUntil: BigInt(validUntil),
    nonce,
    taker: takerRaw as Address,
  };

  const signature = await account.signTypedData({
    domain: {
      name: 'HedgentMarket',
      version: '1',
      chainId: HEDERA_TESTNET_CHAIN_ID,
      verifyingContract: market,
    },
    types: QUOTE_TYPES,
    primaryType: 'Quote',
    message: tuple,
  });

  // Round-trip through the shared strict parser before printing.
  const candidate = [
    {
      side: sideRaw,
      maxUnits: maxUnits.toString(),
      unitPriceMicros: unitPriceMicros.toString(),
      validUntil,
      nonce: nonce.toString(),
      taker: takerRaw,
      signature,
    },
  ];
  parseQuotes(candidate);
  console.log(JSON.stringify(candidate, null, 2));
}

main().catch(() => {
  // Raw errors may embed key material or RPC payloads — never print them.
  fail('unexpected internal error');
});
