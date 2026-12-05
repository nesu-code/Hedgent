/**
 * Hedera testnet endpoints and explorer links. Links are built only from
 * strictly formatted IDs, so stored or caller data can never inject a URL.
 */
export const MIRROR_API = 'https://testnet.mirrornode.hedera.com/api/v1';
const HASHSCAN = 'https://hashscan.io/testnet';

const NATIVE_TX_RE = /^0\.0\.\d+-\d+-\d+$/;
const EVM_TX_RE = /^0x[0-9a-f]{64}$/;
const ENTITY_RE = /^0\.0\.\d+$/;

/** Hedera-native transaction ID (`0.0.x-seconds-nanos`) or EVM tx hash. */
export function txLink(id: string | null): string | null {
  if (id === null || !(NATIVE_TX_RE.test(id) || EVM_TX_RE.test(id))) return null;
  return `${HASHSCAN}/transaction/${id}`;
}

export function topicLink(topicId: string | null): string | null {
  if (topicId === null || !ENTITY_RE.test(topicId)) return null;
  return `${HASHSCAN}/topic/${topicId}`;
}

export function contractLink(address: string): string {
  return `${HASHSCAN}/contract/${address}`;
}
