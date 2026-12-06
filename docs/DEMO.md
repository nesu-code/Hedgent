# Demo video script (target 3:30, hard limit 4:00)

ETHGlobal rules for this event: 2 to 4 minutes, at least 720p, no speed-up (cutting waits is fine), no AI voiceover
or text-to-speech, no phone recording. Live finalist judging is 4 minutes of demo plus 3 of Q&A, so the same flow
works for both. Record real voices, one take per scene, then cut the waiting.

## The story (one sentence, in the first 15 seconds)

**An AI agent on Hedera has a budget. When prices move, the budget shrinks. Hedgent lets the agent protect it by
itself: it pays a small amount up front, it cannot be liquidated, and every decision is on Hedera before it acts.**

Open with the agent, not the technology: "Agents on Hedera can now hold a wallet with spending limits. Their
costs move with prices: HBAR for fees, GPUs, tokens. Here is an agent that protects its own budget."

Do not lead with GPUs; they are one example of a cost. Do not say LONG or SHORT; say up and down.

## Scenes

| Time | Scene | Show | Say |
|---|---|---|---|
| 0:00 to 0:20 | The problem | One slide, max 3 bullets: an agent pays for fees, data and GPUs; those prices move; leverage and liquidation are the wrong tool | The one sentence above |
| 0:20 to 0:50 | The markets | `/markets`: four open markets as questions (BTC, H100 rental price, HBAR, a Polymarket odds market), each with the real price and an estimate for Up and Down | One product, many prices. You can also protect a Polymarket bet |
| 0:50 to 1:20 | A person protects themselves | Click **Down** on BTC: the real price chart, the Protect panel (you pay $X, best case, worst case, break-even), "never liquidated" | Pay a little now, see exactly what you get at each price, lose at most what you paid |
| 1:20 to 2:30 | The agent does it for you | `/console` **Runway**: the agent's exposure and coverage. One cycle: it buys the price data over x402, the model decides, **HOLD** when a quote is not worth it (read the reason), **Down** when it is, the order fills, coverage goes up. Show the guardrail: a large order waits for a human | The model only picks a side or HOLD. The size comes from the exposure, in code, inside hard caps. The decision is anchored on Hedera before the order |
| 2:30 to 2:55 | Proof | HashScan: the HCS decision message, the fill transaction, the x402 payment; the mirror node `curl` from `JUDGES.md` | Nothing is mocked on testnet; anyone can check each step |
| Optional, 20 s (cut first if over 4:00) | A problem people recognise | `/markets`, the USD/IDR card: "Will the rupiah be weaker in 6 days? (USD/IDR above Rp 18,400)". Click **Up** (rupiah weaker): the Protect panel shows Rp prices, what you pay and the best case | "Our Claude seats cost $14,400 a year, billed in dollars; when the rupiah falls the rupiah bill grows. Pay about 4% up front, get USDC back if the rupiah weakens, lose at most the premium." Say it is testnet and a bank forward is the simpler real answer. Details in `docs/AI_BILL_IDR.md` |
| 2:55 to 3:15 | Other agents can use it | `docs/MCP.md` (any MCP client can read markets and get a quote) and `docs/AGENTS.md`; the Advisor sells a hedge plan for $0.02 over x402 | Say plainly what works today |
| 3:15 to 3:30 | Honest limits | Slide: testnet only, the maker is us, outside revenue is $0, one publisher settles, similar capped-claim designs exist (PIRY, Agate) | Say the limits before the judges do |

## Evidence tabs to have open

- `/markets`, a BTC market in `/app`, `/console` (Runway and decisions)
- HashScan: the HCS topic `0.0.11748945`, the fill tx, the x402 payment, a settle tx
- `JUDGES.md` and the README "Who pays whom" table

## Before recording

- Backend on `:3001` with the `SNAPSHOT_*`, `ADVISOR_*` and `BUILDER_ACCOUNT_IDS` variables, and one keeper running
  (check `ps` that there is only one).
- `data/exposures.json` holding the exposure you narrate (a revenue-side exposure gives a Down hedge).
- A fresh cycle: `pnpm --filter @hedgent/server agent --once`. If the model says HOLD, that is a good scene too;
  run it once more for the fill.
- For the person scene: a wallet with test HBAR and test USDC (the token associated).

## Q&A prep (answer these without notes)

- **Who is the counterparty?** The maker quotes and takes the other side. Today that is us, which is the main limit.
  Contract v2 lets any agent make markets; one separate account did it live.
- **PIRY and Agate do the same on H100?** The payoff shape is the same family. We differ in the agent: it pays for
  its own data, decides under caps and anchors every decision on Hedera, and we cover crypto and Polymarket odds.
  They have things we do not (Chainlink CRE, Kuru, passkey sign-in).
- **Why not perps?** Fully backed, no leverage, no liquidation, small tickets, an agent can call it with a wallet.
  Hyperliquid is one of our price sources.
- **Who decides the final price?** One publisher anchors it on HCS and settles; a quorum is the next step. It cost
  us one market (the keeper bug), which we say in the README.
- **What does the AI do versus the code?** The model picks a side or HOLD and explains it; sizing, caps, approval and
  settlement are deterministic.
- **Which parts were written with AI assistance?** See "How AI tools were used" in the README; be ready to explain
  any file.
