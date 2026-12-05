/**
 * Hedera Consensus Service anchoring. Importing this module performs no
 * network access and exposes no key material; `publishHcs` is the single
 * entry point and closes its client in all paths.
 */
import { Client, PrivateKey, TopicMessageSubmitTransaction } from '@hiero-ledger/sdk';
import { canonicalJson } from '../benchmark/index.js';

export interface TopicAnchor {
  topicId: string;
  sequence: string;
  transactionId: string;
}

const MAX_MESSAGE_BYTES = 1024;

export async function publishHcs(message: unknown, env: NodeJS.ProcessEnv = process.env): Promise<TopicAnchor> {
  const accountId = env.HCS_ACCOUNT_ID;
  const privateKey = env.HCS_PRIVATE_KEY;
  const topicId = env.HCS_TOPIC_ID;
  if (!accountId || !privateKey || !topicId) {
    throw new Error('HCS_ACCOUNT_ID, HCS_PRIVATE_KEY and HCS_TOPIC_ID are required');
  }

  const payload = canonicalJson(message);
  if (Buffer.byteLength(payload, 'utf8') > MAX_MESSAGE_BYTES) {
    throw new Error(`HCS payload exceeds ${MAX_MESSAGE_BYTES} bytes; refusing to chunk`);
  }

  const client = Client.forTestnet();
  client.setOperator(accountId, PrivateKey.fromStringECDSA(privateKey));
  try {
    const transaction = new TopicMessageSubmitTransaction()
      .setTopicId(topicId)
      .setMessage(payload)
      .setMaxChunks(1);

    // Optional restricted submit key: when present, the message must be
    // freeze-signed with it; otherwise the operator key itself must be the
    // topic's submit key.
    const submitKey = env.HCS_SUBMIT_KEY;
    const response = submitKey
      ? await (await transaction.freezeWith(client)).sign(PrivateKey.fromStringECDSA(submitKey)).then((signed) => signed.execute(client))
      : await transaction.execute(client);

    const receipt = await response.getReceipt(client);
    const sequence = receipt.topicSequenceNumber;
    if (sequence === null || sequence === undefined) {
      throw new Error('HCS receipt returned no topic sequence number');
    }
    const transactionId = response.transactionId?.toString();
    if (!transactionId) throw new Error('HCS response returned no transaction id');
    return { topicId, sequence: sequence.toString(), transactionId };
  } finally {
    client.close();
  }
}
