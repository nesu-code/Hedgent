/**
 * Private operator CLI: create (or resume) the hedger's HCS-10 agent on Hedera
 * testnet with the Hashgraph Online standards SDK and register it in the HOL
 * HCS-10 registry. Idempotent: every step is stored and never repeated.
 * Env: HEDGER_PRIVATE_KEY (raw ECDSA key of INFERENCE_PAYER_ID), INFERENCE_PAYER_ID,
 * HEDGENT_DB_PATH, optional HOL_REGISTRY_URL.
 * Usage: register-hcs10
 */
import { AIAgentCapability, HCS10Client, InboundTopicType, RegistryBrokerClient } from '@hashgraphonline/standards-sdk';
import { PrivateKey } from '@hiero-ledger/sdk';
import { buildIdentity } from '../agent/identity.js';
import { getHcs10, hcs10Uid, initHcs10Store, saveHcs10Step } from '../agent/hcs10-store.js';
import { ACCOUNT_ID_RE } from '../lib/guards.js';
import { fail, openOperatorDb, requiredEnv } from './common.js';

const env = process.env;
const accountId = requiredEnv(env, 'INFERENCE_PAYER_ID');
if (!ACCOUNT_ID_RE.test(accountId)) fail('INFERENCE_PAYER_ID must be 0.0.<id>');
const key = requiredEnv(env, 'HEDGER_PRIVATE_KEY');
if (!/^0x[0-9a-f]{64}$/.test(key)) fail('HEDGER_PRIVATE_KEY must be raw lowercase 0x + 64 hex');

const db = openOperatorDb(env);
initHcs10Store(db);
let rec = getHcs10(db, accountId);
if (rec?.registryRef) {
  console.log(JSON.stringify({ status: 'already-registered', ...rec }));
  process.exit(0);
}

const client = new HCS10Client({
  network: 'testnet',
  operatorId: accountId,
  operatorPrivateKey: key,
  keyType: 'ecdsa',
  logLevel: 'warn',
});

if (!rec?.inboundTopicId || !rec.outboundTopicId) {
  // The SDK's own topic factory (HCS-10 memos, outbound admin+submit keys, public inbound).
  const topics = await (
    client as unknown as {
      _createEntityTopics(ttl: number, existing: object, account: string, type: InboundTopicType): Promise<{ inboundTopicId: string; outboundTopicId: string }>;
    }
  )._createEntityTopics(60, { outboundTopicId: rec?.outboundTopicId ?? '', inboundTopicId: rec?.inboundTopicId ?? '' }, accountId, InboundTopicType.PUBLIC);
  saveHcs10Step(db, accountId, { inboundTopicId: topics.inboundTopicId, outboundTopicId: topics.outboundTopicId });
  rec = getHcs10(db, accountId);
}
const inboundTopicId = rec?.inboundTopicId as string;
const outboundTopicId = rec?.outboundTopicId as string;

const uaid = buildIdentity({
  role: 'hedger',
  nativeId: `hedera:testnet:${accountId}`,
  uid: hcs10Uid(rec),
  topicId: '0.0.0',
  marketAddress: '0x0',
  seriesId: 'n/a',
}).uaid;

// The SDK's Kiloscribe inscription service (HCS-11 profile storage) and the
// moonscape.tech guarded registry no longer answer (401 / HTML), so the profile
// goes to the HOL Registry Broker (off-chain index of HCS-10 agents, free to register, no HashScan transaction).
const k = PrivateKey.fromStringECDSA(key);
const broker = new RegistryBrokerClient({ baseUrl: env.HOL_REGISTRY_URL ?? 'https://hol.org/registry/api/v1' } as never);
await broker.authenticateWithLedgerCredentials({
  accountId,
  network: 'hedera:testnet',
  sign: async (m: string) => ({ signature: Buffer.from(k.sign(Buffer.from(m, 'utf8'))).toString('base64'), signatureKind: 'raw', publicKey: k.publicKey.toStringDer() }),
} as never);
const response = await broker.registerAgent({
  profile: {
    version: '1.0',
    type: 1,
    display_name: 'Hedgent Hedger',
    alias: 'hedgent_hedger',
    bio: 'Pays for LLM inference over x402 on Hedera, then hedges the AI-cost bill by buying LONG/SHORT claims on the Hedgent cost-index market, or holds. Sizing is capped in code (order, budget, wallet, inventory). Prices: GET /v1/markets.',
    uaid,
    inboundTopicId,
    outboundTopicId,
    aiAgent: { type: 0, capabilities: [AIAgentCapability.MARKET_INTELLIGENCE, AIAgentCapability.TRANSACTION_ANALYTICS, AIAgentCapability.API_INTEGRATION], model: env.DECISION_MODEL ?? 'unknown' },
  },
  communicationProtocol: 'hcs-10',
  registry: 'hashgraph-online',
  metadata: { nativeId: `hedera:testnet:${accountId}`, provider: 'hedgent' },
} as never);
// The broker re-issues its own did-based UAID (registry=hashgraph-online); keep it as the lookup key.
const ref = (response as { uaid?: string }).uaid;
if (!ref) fail('registry broker returned no reference; steps so far are stored; rerun resumes');
saveHcs10Step(db, accountId, { uaid, registryRef: ref });
rec = getHcs10(db, accountId);
console.log(JSON.stringify({ status: 'registered', ...rec }));
process.exit(0);
