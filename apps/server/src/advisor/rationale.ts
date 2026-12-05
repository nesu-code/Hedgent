/**
 * The model's only job in the advisor: one short sentence per exposure. It
 * sees numbers and enums, never user-supplied text (no labels or ids), and its
 * output cannot change any plan figure. Any failure throws and the caller
 * serves the deterministic template, so a paid call never fails on the model.
 */
import { requestLlm, type LlmConfig } from '../llm/gateway.js';
import { isRecord } from '../lib/guards.js';
import { MAX_RATIONALE_CHARS, type AdviceItem } from './plan.js';
import type { Exposure } from '../agent/exposure.js';

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;
const MAX_OUTPUT_TOKENS = 1500;

export interface RationaleResult {
  texts: string[];
  usage: { inputTokens: number; outputTokens: number } | null;
}

const FORMAT = {
  format: {
    type: 'json_schema',
    name: 'hedge_rationales',
    strict: true,
    schema: {
      type: 'object',
      properties: { rationales: { type: 'array', items: { type: 'string' } } },
      required: ['rationales'],
      additionalProperties: false,
    },
  },
};

function promptFor(exposures: Exposure[], items: AdviceItem[]): string {
  const facts = exposures.map((e, i) => ({
    n: i + 1,
    kind: e.kind,
    hurtsWhen: e.hurtsWhen,
    hedgeRatioPct: e.hedgeRatioPct,
    side: items[i].side,
    claims: items[i].claims,
    hasOpenMarket: items[i].market !== null,
  }));
  return [
    'You write one-line rationales for a testnet hedge plan. The plan numbers are fixed and already computed; do not change or restate prices.',
    'For each numbered exposure write one plain sentence (max 160 chars, single line, no Markdown) saying why that side and claim count hedges it,',
    'or that nothing can be hedged when hasOpenMarket is false.',
    `Facts: ${JSON.stringify(facts)}`,
    `Return only a JSON object {"rationales": [...]} with exactly ${facts.length} strings, in order.`,
  ].join(' ');
}

function validate(value: unknown, count: number): string[] {
  if (!isRecord(value) || Object.keys(value).length !== 1 || !Array.isArray(value.rationales)) throw new Error('rationales shape invalid');
  if (value.rationales.length !== count) throw new Error('rationales count mismatch');
  return value.rationales.map((r) => {
    if (typeof r !== 'string' || r.trim().length === 0 || r.length > MAX_RATIONALE_CHARS) throw new Error('rationale missing or over 160 chars');
    if (CONTROL_CHARS.test(r)) throw new Error('rationale contains control characters');
    return r;
  });
}

function readUsage(usage: unknown, llm: LlmConfig): RationaleResult['usage'] {
  if (!isRecord(usage)) return null;
  const input = llm.provider === 'openai' ? usage.input_tokens : usage.prompt_tokens;
  const output = llm.provider === 'openai' ? usage.output_tokens : usage.completion_tokens;
  if (!Number.isSafeInteger(input) || !Number.isSafeInteger(output) || (input as number) < 0 || (output as number) < 0) return null;
  return { inputTokens: input as number, outputTokens: output as number };
}

export type RationaleWriter = (exposures: Exposure[], items: AdviceItem[], model: string, llm: LlmConfig, fetcher?: typeof fetch) => Promise<RationaleResult>;

/** One provider call, low reasoning effort, no retries: the template is the safety net. */
export const writeRationales: RationaleWriter = async (exposures, items, model, llm, fetcher = fetch) => {
  const { text, usage } = await requestLlm(llm, model, promptFor(exposures, items), MAX_OUTPUT_TOKENS, fetcher, FORMAT, { reasoningEffort: 'low' });
  return { texts: validate(JSON.parse(text), exposures.length), usage: readUsage(usage, llm) };
};
