/**
 * Deterministic on-chain agent identity for the hedger and the maker.
 *
 * FORMAT: HCS-14 `uaid:aid`. Checked byte for byte against the Hashgraph
 * Online `@hashgraphonline/standards-sdk` (HCS14Client) in
 * test/identity-sdk-vectors.test.ts: same canonical JSON, SHA-384, Base58
 * and param order. See docs/AGENT_IDENTITY.md for what is and is not covered.
 * Pure functions only: no I/O, no keys.
 */
import { createHash } from 'node:crypto';
import { canonicalJson } from '../benchmark/index.js';

export type AgentRole = 'hedger' | 'maker';

export const IDENTITY_FORMAT = 'hcs-14';
/** Format string of the first two registrations (topic messages #467 and #468). */
export const LEGACY_IDENTITY_FORMAT = 'hcs-14-style-unverified';
export const IDENTITY_REGISTRY = 'hedgent';
/** The hedger is a real HCS-10 agent (see register-hcs10); the maker has no HCS-10 presence. */
export const PROTOCOLS: Record<AgentRole, string> = { hedger: 'hcs-10', maker: 'hedgent-v1' };
export const IDENTITY_VERSION = '1';

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Bitcoin-alphabet base58, the alphabet the SDK's `base58Encode` uses. */
export function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = '1' + out;
  }
  return out;
}

export interface AgentIdentityInput {
  role: AgentRole;
  /** CAIP-10 native id, e.g. `hedera:testnet:0.0.123` or `eip155:296:0x..`. */
  nativeId: string;
  /**
   * HCS-14 `uid` param. HCS-10 agents use `<inboundTopicId>@<accountId>`; `0`
   * (the spec's "not applicable") when omitted. Not part of the hash.
   */
  uid?: string;
  /** HCS topic where this agent's decisions/registration are anchored. */
  topicId: string;
  /** Market contract address the agent operates on. */
  marketAddress: string;
  seriesId: string;
}

export interface AgentIdentity {
  role: AgentRole;
  uaid: string;
  idFormat: typeof IDENTITY_FORMAT;
  nativeId: string;
  name: string;
  protocol: string;
}

const NAMES: Record<AgentRole, string> = { hedger: 'hedgent-hedger', maker: 'hedgent-maker' };

/**
 * The six hashed fields. Normalization and key order match the SDK's
 * `canonicalizeAgentData`: registry/protocol lowercased, strings trimmed,
 * skills sorted numerically, keys in the SDK's fixed order skills, name,
 * nativeId, protocol, registry, version (not plain alphabetical, which the
 * first two registrations used). Skills are empty: no taxonomy ids claimed.
 */
export function canonicalAidInput(input: Pick<AgentIdentityInput, 'role' | 'nativeId'>): string {
  const nativeId = input.nativeId.trim();
  if (PROTOCOLS[input.role] === 'hcs-10' && !/^hedera:(mainnet|testnet|previewnet|devnet):\d+\.\d+\.\d+$/.test(nativeId)) {
    throw new Error('HCS-14: for protocol hcs-10 nativeId must be CAIP-10 hedera:<network>:<account>');
  }
  return JSON.stringify({
    skills: [] as number[],
    name: NAMES[input.role].trim(),
    nativeId,
    protocol: PROTOCOLS[input.role].trim().toLowerCase(),
    registry: IDENTITY_REGISTRY.trim().toLowerCase(),
    version: IDENTITY_VERSION.trim(),
  });
}

export function buildIdentity(input: AgentIdentityInput): AgentIdentity {
  const hash = base58(createHash('sha384').update(canonicalAidInput(input), 'utf8').digest());
  const protocol = PROTOCOLS[input.role];
  const nativeId = input.nativeId.trim();
  // Param order uid, registry, proto, nativeId, as the SDK's buildParamString.
  const uaid = `uaid:aid:${hash};uid=${input.uid ?? '0'};registry=${IDENTITY_REGISTRY};proto=${protocol};nativeId=${nativeId}`;
  return { role: input.role, uaid, idFormat: IDENTITY_FORMAT, nativeId, name: NAMES[input.role], protocol };
}

const CAPABILITIES: Record<AgentRole, { does: string; guardrails: string[] }> = {
  hedger: {
    does: 'Pays for LLM inference via x402 on Hedera, then hedges the AI-cost bill by buying LONG/SHORT claims on the cost-index market, or holds.',
    guardrails: [
      'size = min(risk_bps of bill, per-order spend, series budget, wallet balance, order units, quote max, available claims)',
      'one fulfilled payment yields at most one hedge run; no automatic retries',
      'taker-bound EIP-712 maker quotes only; freshness and market timing revalidated before signing',
      'decision anchored to HCS before any fill',
    ],
  },
  maker: {
    does: 'Quotes taker-bound EIP-712 prices on LONG/SHORT cost-index claims and holds claim inventory in the market contract.',
    guardrails: ['quotes are signed per taker with nonce and expiry', 'maxUnits capped per quote'],
  },
};

export interface AgentRegistration {
  v: 1;
  kind: 'agent-registration';
  idFormat: typeof IDENTITY_FORMAT | typeof LEGACY_IDENTITY_FORMAT;
  uaid: string;
  role: AgentRole;
  name: string;
  nativeId: string;
  description: string;
  market: { address: string; seriesId: string; network: 'hedera-testnet' };
  guardrails: string[];
  anchorTopicId: string;
}

export function buildRegistration(input: AgentIdentityInput): AgentRegistration {
  const id = buildIdentity(input);
  const caps = CAPABILITIES[input.role];
  return {
    v: 1,
    kind: 'agent-registration',
    idFormat: IDENTITY_FORMAT,
    uaid: id.uaid,
    role: input.role,
    name: id.name,
    nativeId: id.nativeId,
    description: caps.does,
    market: { address: input.marketAddress, seriesId: input.seriesId, network: 'hedera-testnet' },
    guardrails: caps.guardrails,
    anchorTopicId: input.topicId,
  };
}

export function registrationHash(reg: AgentRegistration): string {
  return createHash('sha256').update(canonicalJson(reg), 'utf8').digest('hex');
}

/**
 * Compact HCS message (publishHcs caps payloads at 1024 bytes): identity plus
 * the sha-256 of the full registration document served by GET /v1/agents, so
 * the document can be checked against the anchor.
 */
export function anchorMessage(reg: AgentRegistration): Record<string, unknown> {
  return {
    v: 1,
    kind: 'agent-registration',
    idFormat: reg.idFormat,
    uaid: reg.uaid,
    role: reg.role,
    nativeId: reg.nativeId,
    market: reg.market.address,
    seriesId: reg.market.seriesId,
    registrationSha256: registrationHash(reg),
  };
}
