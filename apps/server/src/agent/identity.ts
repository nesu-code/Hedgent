/**
 * Deterministic on-chain agent identity for the hedger and the maker.
 *
 * FORMAT STATUS: "HCS-14-style, unverified format". The UAID layout follows
 * what the public HCS-14 pages describe (`uaid:aid:<base58 sha-384 of a
 * canonical six-field JSON>;uid=..;registry=..;proto=..;nativeId=..`), but no
 * published test vector with a concrete hash exists, so byte-for-byte
 * interoperability with the Hashgraph Online SDK is NOT claimed. See
 * docs/AGENT_IDENTITY.md. Pure functions only: no I/O, no keys.
 */
import { createHash } from 'node:crypto';
import { canonicalJson } from '../benchmark/index.js';

export type AgentRole = 'hedger' | 'maker';

export const IDENTITY_FORMAT = 'hcs-14-style-unverified';
export const IDENTITY_REGISTRY = 'hedgent';
export const IDENTITY_PROTOCOL = 'hedgent-v1';
export const IDENTITY_VERSION = '1';

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Bitcoin-alphabet base58 (the alphabet HCS-14 uses is not verified). */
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
  /** CAIP-10 style native id, e.g. `hedera:testnet:0.0.123` or `eip155:296:0x..`. */
  nativeId: string;
  /** Hedera account id when known (hedger); the uid parameter falls back to nativeId. */
  accountId?: string;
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
}

const NAMES: Record<AgentRole, string> = { hedger: 'hedgent-hedger', maker: 'hedgent-maker' };

/** The six hashed fields per the HCS-14 description; skills left empty (taxonomy not verified). */
export function canonicalAidInput(input: Pick<AgentIdentityInput, 'role' | 'nativeId'>): string {
  return canonicalJson({
    registry: IDENTITY_REGISTRY,
    name: NAMES[input.role],
    version: IDENTITY_VERSION,
    protocol: IDENTITY_PROTOCOL,
    nativeId: input.nativeId.trim(),
    skills: [],
  });
}

export function buildIdentity(input: AgentIdentityInput): AgentIdentity {
  const hash = base58(createHash('sha384').update(canonicalAidInput(input), 'utf8').digest());
  const uid = input.accountId ?? input.nativeId;
  const uaid = `uaid:aid:${hash};uid=${uid};registry=${IDENTITY_REGISTRY};proto=${IDENTITY_PROTOCOL};nativeId=${input.nativeId}`;
  return { role: input.role, uaid, idFormat: IDENTITY_FORMAT, nativeId: input.nativeId, name: NAMES[input.role] };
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
  idFormat: typeof IDENTITY_FORMAT;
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
