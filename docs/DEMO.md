# Demo video script (target 3:30–4:00)

ETHGlobal rules for this event: 2–4 minutes, at least 720p, no speed-up (cutting waits is fine),
no AI voiceover or text-to-speech, no phone recording, no music-with-captions instead of talking.
Live finalist judging is 4 minutes of demo plus 3 of Q&A, so the same flow works for both.

Record with real voices, in one take per scene, then cut the waiting.

## Pitch line (say it in the first 15 seconds)

Every AI agent that pays its own way has a short position on compute prices: when GPU and token
prices spike, its runway shrinks. Hedgent lets the agent close that position itself, on Hedera,
with fully collateralized claims, no leverage and no liquidation.

## Scenes

| Time | Scene | Show | Say |
|---|---|---|---|
| 0:00–0:20 | Problem | One slide, max 4 bullets: runway risk, GPU price spikes, no per-agent hedge exists | The pitch line above |
| 0:20–0:50 | The market | `/app`: H100 market, index, band, expiry countdown, fair LONG/SHORT; the payoff chart | LONG pays $0–$1 along the band, SHORT pays the rest, a pair always redeems for $1 |
| 0:50–1:50 | The agent decides | `/console` Agents panel: purchased snapshot (x402 receipt), signals (trend, volatility, edge), the model's `{side, reason}` | The model only picks a side; sizing is deterministic integer math inside hard caps |
| 1:50–2:30 | Guardrails | A large order parks as `pending_approval`; run `market approve <jobId>` and show it proceed | Above the threshold a human must approve; the decision is anchored on HCS before any fill |
| 2:30–3:00 | Competition | The speculator agent trades the opposite view against the same maker | Two agents, different strategies, one market |
| 3:00–3:30 | Proof | HashScan: fill tx, HCS decision anchor, settlement, redeem; `/v1/proof/:seriesId` bill comparison | Every step is verifiable; nothing is mocked on testnet |
| 3:30–4:00 | Honest limits + next | Slide: testnet only, operator-published settlement, one maker; next: more indices, quorum publishers | Say the limits before the judges do |

## Before recording

- Run `pnpm --filter @hedgent/server sim:e2e --open 300 --move 10 --keep-server`, then point the web app at
  the printed API with `HEDGENT_API=<api> pnpm --filter @hedgent/web dev`.
- Have these tabs ready: `/app`, `/console`, the fill tx, the HCS anchor, the settlement tx.
- Use a short market (5 minutes) and cut the waiting, or a pre-settled market for the proof scene.
