# Agent identity (HCS-14 and HCS-10)

Hedgent gives the hedger and the maker a deterministic identifier and anchors a
registration for each on the existing HCS topic. **The UAID construction is verified byte for byte against
the Hashgraph Online SDK** (`@hashgraphonline/standards-sdk` 0.1.192, `HCS14Client`); see "Verified" below. The
first two registrations used an older, non-matching format and are kept as history.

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

## Verified against the SDK (HCS-14)

`apps/server/test/identity-sdk-vectors.test.ts` builds the UAIDs with `HCS14Client.canonicalizeAgentData` and
`createUaid` and compares them to `buildIdentity` for the hedger (with and without `uid`) and the maker.

Matches the SDK exactly: canonical JSON of the six fields (registry and protocol lowercased, strings trimmed,
skills sorted, **key order skills, name, nativeId, protocol, registry, version**), SHA-384, Bitcoin-alphabet
Base58, param order `uid;registry;proto;nativeId`, `uid=0` when not applicable, `uid=<inbound>@<account>` for an
HCS-10 agent, CAIP-10 `hedera:testnet:<account>` and `eip155:296:<address>`, and the rule that protocol `hcs-10`
requires a Hedera CAIP-10 nativeId.

Still differs or is our choice: `registry=hedgent` is our own registry label (the SDK's broker uses
`hashgraph-online`); skills are empty (no taxonomy ids claimed); the maker's protocol `hedgent-v1` is ours; the
topic anchor message and the registration document served by `GET /v1/agents` are not defined by HCS-14.
No SDK code is used at runtime for HCS-14 (test-only comparison); the SDK is a dependency because the HCS-10 CLI uses it.

### What was wrong in registrations #467 and #468

They used `idFormat: hcs-14-style-unverified`: canonical JSON with **alphabetical** keys (name, nativeId,
protocol, registry, skills, version) instead of the SDK's order, so the hash differed; the hedger used
`uid=<account>` and protocol `hedgent-v1`. Those UAIDs therefore do not resolve to the SDK's output. They stay on
the topic as history and in the DB. Corrected registrations were anchored as messages #590 (hedger) and #591
(maker) on topic 0.0.11748945, with `idFormat: hcs-14`.

## HCS-10 agent (hedger)

`pnpm --filter @hedgent/server agent:register-hcs10` (idempotent, state in table `agent_hcs10` of the operator DB,
a step already stored is never repeated). The hedger is the existing account 0.0.11733210 (key `HEDGER_PRIVATE_KEY`).
Run it before `agent:register` so the hedger UAID carries `uid=<inbound>@<account>`.

Live on testnet (2026-12-06):
- Account: [0.0.11733210](https://hashscan.io/testnet/account/0.0.11733210)
- Inbound topic (public): [0.0.11760383](https://hashscan.io/testnet/topic/0.0.11760383)
- Outbound topic: [0.0.11760382](https://hashscan.io/testnet/topic/0.0.11760382)
- Our UAID: `uaid:aid:3DeADVxCZztnJYuVEbb194PyjU4G3m65kb6pqWXfevqvqgzPREXJENAozEJbSJ3udv;uid=0.0.11760383@0.0.11733210;registry=hedgent;proto=hcs-10;nativeId=hedera:testnet:0.0.11733210`
- Registry: HOL Registry Broker (`https://hol.org/registry/api/v1`), authenticated with a ledger signature, free
  (0 credits). The broker re-issued its own did-based UAID (resolvable via `GET /v1/agents`, field `hcs10[].registry.resolveUrl`)
  and labelled the native id `hedera:mainnet:...` although the topics are testnet.

What did not work, and so is NOT done:
- The SDK's default paths are dead: Kiloscribe inscription (HCS-11 profile storage) answers 401 "Could not get user"
  for any account, and the `moonscape.tech` guarded registry returns HTML. So **there is no on-chain HCS-11 profile**
  (no `hcs-11:` account memo) and **no on-chain HCS-10 registry-topic message / HashScan registry transaction**.
  We did not find a published testnet registry topic id and did not guess one.
- Registration is therefore an entry in the HOL broker index, not an on-chain registry write.
- The HCS-10 agent does not answer inbound messages (connection handshake is more than a small addition).

## What this repo does
- `apps/server/src/agent/identity.ts`: builds `uaid:aid:<base58 sha384>;uid=..;registry=hedgent;proto=<hcs-10|hedgent-v1>;nativeId=..`
  from the six canonical fields (skills empty). Hedger nativeId
  `hedera:testnet:<INFERENCE_PAYER_ID>`; maker nativeId `eip155:296:<evm address>` (CAIP-10 EVM).
- Registration document = identity + description + market + guardrails + decision topic.
  The HCS message (1024-byte cap in `publishHcs`) carries the UAID, role, market
  and the SHA-256 of the full document. The full document is served by `GET /v1/agents`.
- `pnpm --filter @hedgent/server agent:register [seriesId]` publishes once per
  UAID. A `RESERVED` row is written first; a failed/interrupted publish is never
  retried automatically (status `ambiguous`, exit 1): inspect the topic.

## Could not verify

- The GitHub spec repo (hashgraph-online/hcs-improvement-proposals) was not read; the spec text comes from hol.org
  pages and the behavior from the SDK source.
- ERC-8004 (draft) was not researched or implemented. `did:hedera` derivation was not used.
- Whether the HOL broker's `hedera:mainnet` labelling is a broker bug or a network-mapping quirk.
