# Agent identity (HCS-14-style)

Hedgent gives the hedger and the maker a deterministic identifier and anchors a
registration for each on the existing HCS topic. **The format is HCS-14-style
and unverified: we do not claim HCS-14 compliance or SDK interoperability.**

## What the public docs say (read via page fetch, not the spec repo)

Sources:
- https://hol.org/docs/standards/hcs-14
- https://hol.org/blog/hcs-14-universal-agent-ids
- https://hol.org/standards/universal-agent-id

Findings:
- A UAID is `uaid:aid:{id};{params}` (registry-generated "AID" target) or
  `uaid:did:{id};{params}` (wraps an existing DID's method-specific id).
  Spec example: `uaid:aid:QmX4fB9XpS3yKqP8MHTbcQW7R6wN4PrGHz;uid=0;registry=hol;nativeId=hedera:testnet:0.0.123456`.
- Params are `;`-separated `key=value`: `uid` (required, `0` if n/a), `registry`,
  `proto`, `nativeId`, `domain`, `src`; stated order uid, registry, proto, nativeId, domain.
- AID id: SHA-384 over canonical JSON of exactly six fields (registry, name,
  version, protocol, nativeId, skills), strings trimmed, registry/protocol
  lowercased, skills sorted numerically, keys sorted; hash is Base58 encoded.
  Skill ids 40-99 reserved.
- Hedera `nativeId` is CAIP-10 style: `hedera:testnet:0.0.x`. For HCS-10 agents
  `uid` is `inboundTopicId@accountId`.
- HCS-11 profiles "shall include a top-level `uaid` field"; the profile holds
  mutable data (name, capabilities, endpoints, HCS-10 topics) and the UAID
  stays stable. The account memo can point at the profile (`hcs-11:hcs://1/0.0.x`).

## What this repo does

- `apps/server/src/agent/identity.ts`: builds `uaid:aid:<base58 sha384>;uid=..;registry=hedgent;proto=hedgent-v1;nativeId=..`
  from the six canonical fields (skills empty). Hedger nativeId
  `hedera:testnet:<INFERENCE_PAYER_ID>`; maker nativeId `eip155:296:<evm address>` (CAIP-10 EVM).
- Registration document = identity + description + market + guardrails + decision topic.
  The HCS message (1024-byte cap in `publishHcs`) carries the UAID, role, market
  and the SHA-256 of the full document. The full document is served by `GET /v1/agents`.
- `pnpm --filter @hedgent/server agent:register [seriesId]` publishes once per
  UAID. A `RESERVED` row is written first; a failed/interrupted publish is never
  retried automatically (status `ambiguous`, exit 1): inspect the topic.

## Could not verify

- The GitHub spec source (hashgraph-online/hcs-improvement-proposals) was not
  reachable by the path tried (404); everything above comes from the hol.org pages.
- No concrete test vector hash exists in the docs (placeholders), so our hash
  cannot be checked against the reference implementation. Canonical JSON
  serialization details, Base58 alphabet (we use Bitcoin's) and empty-skills
  handling are assumptions.
- The docs themselves are inconsistent on param order (spec says `uid` first,
  reference code reportedly differs) and one test vector's nativeId.
- The pages define no HCS topic anchoring/discovery for UAIDs: topic, message
  format, and indexing by any HCS-14 registry are our own, not a standard.
  We do not create an HCS-11 profile or `uaid` memo, and do not use HCS-10.
- `did:hedera` derivation from an account is not defined by the pages.
- ERC-8004 (draft) was not researched or implemented.
