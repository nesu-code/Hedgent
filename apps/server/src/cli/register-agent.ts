/**
 * Private operator CLI: publish each agent's registration to the HCS topic,
 * exactly once per UAID. Re-running is a no-op for anchored identities.
 * Env: HCS_* (see publishHcs), HEDGENT_MARKET_ADDRESS, INFERENCE_PAYER_ID
 * (hedger account), MAKER_PRIVATE_KEY (maker EVM address derived locally).
 * The hedger's HCS-14 uid is `<inbound>@<account>` once register-hcs10 has run (run it first).
 * Usage: register-agent [seriesId]
 */
import { privateKeyToAccount } from 'viem/accounts';
import { publishHcs } from '../chain/hcs.js';
import { ACCOUNT_ID_RE, EVM_ADDRESS_RE, SLUG_RE } from '../lib/guards.js';
import { buildRegistration, type AgentIdentityInput } from '../agent/identity.js';
import { initIdentityStore, registerOnce } from '../agent/identity-store.js';
import { getHcs10, hcs10Uid, initHcs10Store } from '../agent/hcs10-store.js';
import { fail, openOperatorDb, requiredEnv } from './common.js';

const HEDERA_TESTNET_CHAIN_ID = 296;
const env = process.env;
const seriesId = process.argv[2] ?? 'hedgent-ai-cost-v1';
if (!SLUG_RE.test(seriesId)) fail('invalid seriesId');
const marketAddress = requiredEnv(env, 'HEDGENT_MARKET_ADDRESS');
if (!EVM_ADDRESS_RE.test(marketAddress)) fail('HEDGENT_MARKET_ADDRESS must be an EVM address');
const topicId = requiredEnv(env, 'HCS_TOPIC_ID');
const payer = requiredEnv(env, 'INFERENCE_PAYER_ID');
if (!ACCOUNT_ID_RE.test(payer)) fail('INFERENCE_PAYER_ID must be 0.0.<id>');
const makerKey = requiredEnv(env, 'MAKER_PRIVATE_KEY');
if (!/^0x[0-9a-f]{64}$/.test(makerKey)) fail('MAKER_PRIVATE_KEY must be raw lowercase 0x + 64 hex');
const makerAddress = privateKeyToAccount(makerKey as `0x${string}`).address.toLowerCase();

const db = openOperatorDb(env);
initIdentityStore(db);
initHcs10Store(db);
const base = { topicId, marketAddress, seriesId };
const inputs: AgentIdentityInput[] = [
  { ...base, role: 'hedger', nativeId: `hedera:testnet:${payer}`, uid: hcs10Uid(getHcs10(db, payer)) },
  { ...base, role: 'maker', nativeId: `eip155:${HEDERA_TESTNET_CHAIN_ID}:${makerAddress}` },
];

for (const input of inputs) {
  const reg = buildRegistration(input);
  const result = await registerOnce(db, reg, (m) => publishHcs(m, env));
  console.log(JSON.stringify({ role: reg.role, uaid: reg.uaid, ...result }));
  if (result.status === 'ambiguous') process.exitCode = 1;
}
