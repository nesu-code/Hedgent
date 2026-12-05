# Benchmark index

Typed, canonical, immutable cost-index snapshots with HCS anchoring and a
read-only public API.

## What the index is

A 60/40 weighted blend of an LLM token-cost observation and a GPU hourly-cost
observation against a frozen baseline:

```
llm     = inputRateMicros*1000 + outputRateMicros*500   (micro USD)
indexE6 = floor(1e8 * (60*llm*gpuBase + 40*gpu*llmBase) / (100*llmBase*gpuBase))
```

Rates are micro USD per million tokens / per GPU hour; the token divisor
cancels in the ratio. Division floors exactly once at the final step.
Baseline values are static series configuration — never presented as live
data.

## Modes

- `live` — the operator records a current reading of the documented sources
  and publishes promptly: `sourceObservedAt <= observedAt <= now`, and both
  must be within `maxAgeSeconds` of publish time.
- `replay` — a backtest-style run over historical source data:
  `sourceObservedAt < observedAt` strictly; the run itself must still be
  fresh. The manifest's `mode` marks the whole series; modes never mix.

Both modes are `retrieval: 'operator-recorded'` — there is no automated
scraping anywhere in this module.

## Operator workflow

```sh
# input.json: { "manifest": {...}, "observation": {...} }
HCS_ACCOUNT_ID=0.0.x HCS_PRIVATE_KEY=... HCS_TOPIC_ID=0.0.y \
  pnpm --filter @hedgent/server publish:index input.json
```

The CLI stages the snapshot in SQLite first (idempotent: a duplicate stops
safely with the evidence hash), submits one `<=1024`-byte canonical HCS
message, then attaches the resulting anchor. **If the process is interrupted
after HCS consensus but before the attach**, the snapshot stays staged but
unanchored: nothing is auto-republished and nothing unanchored is ever served
as official. Reconcile manually against the topic before any retry.

## Public API (read-only)

- `GET /v1/index` — latest anchored snapshot across series (404 when empty):
  `{seriesId, mode, evidenceHash, manifestHash, observedAt, sourceObservedAt,
  indexE6, anchor, snapshotUrl}`.
- `GET /v1/index/evidence/<0x-bytes32>` — immutable evidence JSON with the
  parsed manifest, the exact `canonicalSnapshot` string (byte-for-byte
  reproducible: `keccak256(utf8(canonicalSnapshot)) === evidenceHash`), and
  the HCS anchor. Served with `cache-control: immutable`; anchored rows only.

The server never calls HCS or any write path on request, and no HCS keys are
required to serve reads.
