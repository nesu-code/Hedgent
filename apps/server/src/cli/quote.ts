/**
 * Private maker quote-prep CLI: sign one EIP-712 taker-bound quote.
 *
 *   tsx src/cli/quote.ts LONG|SHORT <maxUnits> <unitPriceMicros> <validUntil> <nonce> <taker>
 *
 * On a v2 market (per the registry) any key may sign; <taker> may be 0x000...0 so anyone can fill.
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
  HEDGENT_MARKET_V2_ABI,
  hasOrderBook,
  parseMarketAddress,
  parseQuotes,
  publicClient,
  readMarketConfig,
  requireTestnet,
} from '../chain/market.js';
import { EVM_ADDRESS_RE, INT64_MAX } from '../lib/guards.js';
import { readMarket } from '../market/store.js';
import { signQuote } from '../market/quote.js';
import { fail, openOperatorDb } from './common.js';

const INT_RE = /^(0|[1-9]\d*)$/;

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
  if (!EVM_ADDRESS_RE.test(takerRaw)) fail('taker must be an EVM address');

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
  // v2 markets (any account may quote): signed with the v2 struct, which names the maker and allows a 0x0 taker.
  const version = readMarket(openOperatorDb(env), market)?.version ?? 1;
  const config = await readMarketConfig(client, market, version);
  if (!config.claimsInitialized) fail('market claims not initialized');

  const account = privateKeyToAccount(keyRaw as Hex);
  if (version === 1 && account.address.toLowerCase() !== config.maker.toLowerCase()) {
    fail('MAKER_PRIVATE_KEY does not match the contract maker');
  }

  const block = await client.getBlock();
  const chainTime = Number(block.timestamp);
  if (chainTime >= Number(config.expiry)) fail('market expired');
  if (validUntil <= chainTime) fail('validUntil must be in the future');
  if (validUntil >= Number(config.expiry)) fail('validUntil must precede market expiry');

  const nonceUsed = hasOrderBook(version)
    ? await client.readContract({ address: market, abi: HEDGENT_MARKET_V2_ABI, functionName: 'makerNonces', args: [account.address, nonce] })
    : await client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'makerNonces', args: [nonce] });
  if (nonceUsed) fail('nonce already consumed or cancelled on-chain');

  // Round-trip through the shared strict parser before printing.
  const candidate = [
    await signQuote(keyRaw as Hex, market, { side: sideRaw, maxUnits, unitPriceMicros, validUntil, nonce, taker: takerRaw as Address, ...(hasOrderBook(version) ? { maker: account.address } : {}) }, version),
  ];
  parseQuotes(candidate, version);
  console.log(JSON.stringify(candidate, null, 2));
}

main().catch(() => {
  // Raw errors may embed key material or RPC payloads — never print them.
  fail('unexpected internal error');
});
