/**
 * AI decision seam: the model chooses ONLY the side. The bounded input is
 * built from public index data and quote availability — never receipt IDs,
 * balances, addresses, keys or user input. The returned reason is audit-only
 * public text; it never influences sizing or execution.
 *
 * Any invalid/unavailable provider result is a rejection to the caller —
 * never silently treated as HOLD.
 */
import type { Side } from './policy.js';

export interface DecisionInput {
  mode: 'live' | 'replay';
  indexE6: string;
  lowerE6: string;
  upperE6: string;
  longQuoteAvailable: boolean;
  shortQuoteAvailable: boolean;
}

export interface DecisionResult {
  side: Side;
  reason: string;
}

const ENDPOINT = 'https://api.openai.com/v1/responses';
const TIMEOUT_MS = 30_000;
const MAX_REASON_CHARS = 160;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateReason(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_REASON_CHARS) {
    throw new Error('decision reason missing or over 160 chars');
  }
  if (CONTROL_CHARS.test(value)) throw new Error('decision reason contains control characters');
  return value;
}

function extractOutputText(body: unknown): string {
  if (!isRecord(body)) throw new Error('provider response is not an object');
  if (body.status !== 'completed') throw new Error('provider response not completed');
  if (!Array.isArray(body.output)) throw new Error('provider response has no output array');
  for (const item of body.output) {
    if (!isRecord(item) || item.type !== 'message' || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (isRecord(part) && part.type === 'output_text' && typeof part.text === 'string' && part.text.trim().length > 0) {
        return part.text;
      }
    }
  }
  throw new Error('provider response contains no output text');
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
    'LONG pays more when costs rise toward the upper band; SHORT pays more when costs fall toward the lower band.',
    'Choose exactly one side for a small test hedge, or HOLD if no quote is usable.',
    'Give one concise public reason (max 160 chars, single line, no sensitive data).',
  ].join(' ');
}

export async function decideSide(
  input: DecisionInput,
  model: string,
  apiKey: string,
  fetcher: typeof fetch = fetch
): Promise<DecisionResult> {
  const response = await fetcher(ENDPOINT, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      model,
      input: promptFor(input),
      max_output_tokens: 200,
      store: false,
      text: {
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
      },
    }),
  });
  if (!response.ok) throw new Error(`provider HTTP ${response.status}`);
  const text = extractOutputText(await response.json());
  return strictDecision(JSON.parse(text));
}
