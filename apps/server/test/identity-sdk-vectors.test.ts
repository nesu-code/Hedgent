// Byte-for-byte check of our HCS-14 UAIDs against the Hashgraph Online SDK.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HCS14Client } from '@hashgraphonline/standards-sdk';
import { buildIdentity, canonicalAidInput, PROTOCOLS, type AgentIdentityInput } from '../src/agent/identity.js';

const base = { topicId: '0.0.100', marketAddress: '0x' + '1'.repeat(40), seriesId: 'hedgent-ai-cost-v1' };
const cases: { input: AgentIdentityInput; fields: Record<string, unknown> }[] = [
  {
    input: { ...base, role: 'hedger', nativeId: 'hedera:testnet:0.0.11733210' },
    fields: { registry: 'hedgent', name: 'hedgent-hedger', version: '1', protocol: 'hcs-10', nativeId: 'hedera:testnet:0.0.11733210', skills: [] },
  },
  {
    input: { ...base, role: 'hedger', nativeId: 'hedera:testnet:0.0.11733210', uid: '0.0.42@0.0.11733210' },
    fields: { registry: 'hedgent', name: 'hedgent-hedger', version: '1', protocol: 'hcs-10', nativeId: 'hedera:testnet:0.0.11733210', skills: [] },
  },
  {
    input: { ...base, role: 'maker', nativeId: 'eip155:296:0x' + 'ab'.repeat(20) },
    fields: { registry: 'hedgent', name: 'hedgent-maker', version: '1', protocol: 'hedgent-v1', nativeId: 'eip155:296:0x' + 'ab'.repeat(20), skills: [] },
  },
];

test('canonical JSON, hash and UAID match the SDK byte for byte', async () => {
  const sdk = new HCS14Client();
  for (const { input, fields } of cases) {
    assert.equal(canonicalAidInput(input), sdk.canonicalizeAgentData(fields).canonicalJson);
    const expected = await sdk.createUaid(fields as never, { uid: input.uid ?? '0', proto: PROTOCOLS[input.role] });
    assert.equal(buildIdentity(input).uaid, expected);
  }
});

test('hcs-10 needs a hedera CAIP-10 nativeId, as in the SDK', () => {
  assert.throws(() => canonicalAidInput({ role: 'hedger', nativeId: '0.0.555' }));
  assert.throws(() => new HCS14Client().canonicalizeAgentData({ ...cases[0]!.fields, nativeId: '0.0.555' }));
});
