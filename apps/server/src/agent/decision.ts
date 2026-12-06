/**
 * AI decision seam: the model chooses ONLY the side. The bounded input is
 * built from public index data and quote availability — never receipt IDs,
 * balances, addresses, keys or user input. The returned reason is audit-only
 * public text; it never influences sizing or execution.
 *
 * Any invalid/unavailable provider result is a rejection to the caller —
 * never silently treated as HOLD. Provider/parse failures are retried a fixed
 * number of times: the call is a pure read with no chain or HCS side effects,
 * and one failure would otherwise burn a one-shot paid job.
 */
import type { Side } from './policy.js';
import { requestLlm, type LlmConfig } from '../llm/gateway.js';
import { isRecord } from '../lib/guards.js';
import { describePerp, type PerpContext } from './perp-context.js';
import { describeSignals, type MarketSignals } from './signals.js';

export interface DecisionInput {
  mode: 'live' | 'replay';
  indexE6: string;
  lowerE6: string;
  upperE6: string;
  longQuoteAvailable: boolean;
  shortQuoteAvailable: boolean;
  /** Optional richer context; when absent the model sees only the index and band. */
  signals?: MarketSignals;
  /** Optional read-only Hyperliquid perp positioning; one prompt line, advisory only. Absent when unavailable. */
  perp?: PerpContext;
  /** Exposure-profile guard: the only side the model may answer besides HOLD. */
  allowedSide?: 'LONG' | 'SHORT';
}

export interface DecisionResult {
  side: Side;
  reason: string;
}

const MAX_REASON_CHARS = 160;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

function validateReason(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > MAX_REASON_CHARS) {
    throw new Error('decision reason missing or over 160 chars');
  }
  if (CONTROL_CHARS.test(value)) throw new Error('decision reason contains control characters');
  return value;
}

function strictDecision(value: unknown): DecisionResult {
  if (!isRecord(value)) throw new Error('decision is not an object');
  const keys = Object.keys(value);
  if (keys.length !== 2 || !keys.includes('side') || !keys.includes('reason')) {
    throw new Error('decision must contain exactly side and reason');
  }
  if (value.side !== 'LONG' && value.side !== 'SHORT' && value.side !== 'HOLD') {
    throw new Error('decision side invalid');
  }
  return { side: value.side, reason: validateReason(value.reason) };
}

function promptFor(input: DecisionInput): string {
  return [
    'You are the hedge-side selector for a one-shot testnet cost hedge.',
    `The cost benchmark index is ${input.indexE6} (scaled 1e6) inside settlement band`,
    `[${input.lowerE6}, ${input.upperE6}]. Series mode: ${input.mode}.`,
    `A LONG quote is ${input.longQuoteAvailable ? 'available' : 'unavailable'};`,
    `a SHORT quote is ${input.shortQuoteAvailable ? 'available' : 'unavailable'}.`,
    ...(input.signals ? [describeSignals(input.signals), 'Weigh trend, volatility, time to expiry and quote edge: a quote priced well above fair value is a poor hedge, and HOLD is right when no side is worth its edge.'] : []),
    ...(input.perp ? [describePerp(input.perp)] : []),
    ...(input.allowedSide ? [
      `This hedge covers a declared exposure: you may answer only ${input.allowedSide} or HOLD. The opposite side is not allowed and will be converted to HOLD.`,
      'You are hedging an exposure that is not fully covered yet, not speculating: do not try to predict price direction and do not refuse because the trend looks favorable.',
      'A quote edge up to about 3% of fair is the normal cost of insurance and is acceptable. Answer HOLD only when that side is unavailable, its edge is clearly above 3%, or too little time remains to be worth it.',
    ] : []),
    'LONG pays more when costs rise toward the upper band; SHORT pays more when costs fall toward the lower band.',
    'Choose exactly one side for a small test hedge, or HOLD if no quote is usable.',
    'Give one concise public reason (max 160 chars, single line, no sensitive data).',
    'Return only a JSON object with exactly the keys "side" and "reason". No Markdown or other keys.',
  ].join(' ');
}

const OPENAI_DECISION_FORMAT = {
  format: {
    type: 'json_schema',
    name: 'hedge_decision',
    strict: true,
    schema: {
      type: 'object',
      properties: {
        side: { type: 'string', enum: ['LONG', 'SHORT', 'HOLD'] },
        reason: { type: 'string' },
      },
      required: ['side', 'reason'],
      additionalProperties: false,
    },
  },
};

export const DECISION_ATTEMPTS = 3;
// Measured on the live provider: the signal-rich prompt spends 1,000-1,400 reasoning tokens before the JSON.
const DECISION_MAX_TOKENS = 3000;

export async function decideSide(
  input: DecisionInput,
  model: string,
  llm: LlmConfig,
  fetcher: typeof fetch = fetch
): Promise<DecisionResult> {
  let lastError: unknown;
  for (let attempt = 0; attempt < DECISION_ATTEMPTS; attempt++) {
    try {
      // Reasoning models spend completion tokens on thinking before the JSON; the signal-rich prompt needs real headroom.
      // An operator-wide LLM_MAX_OUTPUT_TOKENS may be tuned for inference; a decision never gets less than the headroom it needs.
      const budgeted = { ...llm, maxOutputTokens: Math.max(llm.maxOutputTokens ?? 0, DECISION_MAX_TOKENS) };
      const { text } = await requestLlm(budgeted, model, promptFor(input), DECISION_MAX_TOKENS, fetcher, OPENAI_DECISION_FORMAT, { reasoningEffort: 'low' });
      const decision = strictDecision(JSON.parse(text));
      if (input.allowedSide && decision.side !== 'HOLD' && decision.side !== input.allowedSide) {
        return { side: 'HOLD', reason: `Model chose ${decision.side}, opposite the allowed ${input.allowedSide} side; converted to HOLD` };
      }
      return decision;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}
