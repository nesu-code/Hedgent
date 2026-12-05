# Demo video script (target 3:40, hard limit 4:00)

ETHGlobal rules for this event: 2–4 minutes, at least 720p, no speed-up (cutting waits is fine),
no AI voiceover or text-to-speech, no phone recording, no music-with-captions instead of talking.
Live finalist judging is 4 minutes of demo plus 3 of Q&A, so the same flow works for both.
Record with real voices, one take per scene, then cut the waiting.

## The one sentence (say it in the first 15 seconds)

**Hedgent lets you protect yourself from a price move. You pay a small amount up front, you cannot be
liquidated, and your AI agent can do it for you.**

Open with a person's problem, not with the technology: "You hold ETH, or you pay for GPUs, and a price move
can hurt. The usual tools are leverage and liquidation. This is the opposite."

## Scenes

| Time | Scene | Show | Say |
|---|---|---|---|
| 0:00–0:20 | The problem | One slide, max 4 bullets: price moves hurt, derivatives are complex, perps liquidate you | The one sentence above |
| 0:20–1:05 | A person protects themselves | `/markets` cards (price, band gauge) → open the H100 market → **Protect**: choose "Price falls", $100, show "You pay about $X, the most you can lose is $X", the "If the final price is…" table, "Never liquidated: you paid up front" | Protection is paid up front; you see exactly what you get at each price |
| 1:05–2:25 | The agent does it for you | `/console` **Runway**: the agent's exposure (GPU rental revenue falls when the price falls), coverage bar. Show the cycle: it buys the index data over x402, the model decides, **HOLD** when a quote is not worth it (read the reason), **SHORT** when it is (read the reason), order fills, coverage goes 0% → 20%. Show the guardrail (a large order waits for a human `market approve`) | The model only chooses a side or HOLD. The size comes from the exposure, in code, inside hard caps. Every decision is anchored on Hedera before it acts |
| 2:25–2:55 | Proof | HashScan: the fill tx, the HCS decision anchor, the x402 data purchase; `/v1/proof` bill comparison on a settled run | Nothing is mocked on testnet; anyone can verify each step |
| 2:55–3:20 | Other agents can earn here | Slide: data sold over x402 to any agent (`/v1/books` data sales), hedge plans sold by the Advisor, market makers (only if shipped and proven live; otherwise say "roadmap"), `docs/AGENTS.md` | Say plainly what works today and what is next |
| 3:20–3:40 | Honest limits | Slide: testnet only, one publisher settles, outside revenue not proven yet, coverage only inside the payout range | Say the limits before the judges do |

## Evidence to have open (tabs)

- `/markets`, the H100 detail page, `/app` (Protect form), `/console` (Runway, Agents table)
- The fill tx on HashScan, the HCS topic, the x402 data purchase tx
- A settled run for the "paid out" and "net bill" proof (from `sim:e2e`)

## Before recording

- Backend on `:3001` with `HEDGE_*` caps and `SNAPSHOT_*` set for this process only; keeper running.
- `data/exposures.json` with the exposure you will narrate (revenue-side exposure for a SHORT).
- A fresh cycle: `pnpm --filter @hedgent/server agent --once`. If the model says HOLD, that is a good scene too; run once more for the fill.
- For the human scene, a wallet with test HBAR and test USDC (token associated).

## Q&A prep (answer these without notes)

- Who is the counterparty? The maker quotes and takes the other side; today that is us, which is the main limit.
- Why not CME or perps? Fully backed, no leverage, no liquidation, small tickets, and agents can call it with a wallet.
- Who decides the final price? One publisher anchors it on HCS and settles; a quorum is the next step.
- What does the AI do versus the code? The model picks a side or HOLD and explains it; sizing, caps, approval and settlement are deterministic.
- Which parts were written with AI assistance? See "How AI tools were used" in the README, and be ready to explain any file.
