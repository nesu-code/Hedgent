/**
 * Fixed, bounded provider call for the demo inference job: non-user prompt,
 * usage-only return. Usage must carry exact numeric fields — absent or zero
 * usage fails the job rather than minting unverifiable metering.
 */
import { requestLlm, type LlmConfig } from '../llm/gateway.js';
import { isRecord } from '../lib/guards.js';

export interface InferenceUsage {
  inputTokens: number;
  outputTokens: number;
}

const FIXED_PROMPT = 'In one sentence, summarize why a fixed-price AI service should track inference costs.';
const MAX_OUTPUT_TOKENS = 128;

export async function runFixedInference(
  model: string,
  llm: LlmConfig,
  fetcher: typeof fetch = fetch
): Promise<InferenceUsage> {
  const { usage } = await requestLlm(llm, model, FIXED_PROMPT, MAX_OUTPUT_TOKENS, fetcher);
  if (!isRecord(usage)) throw new Error('inference provider usage missing');
  const inputTokens = llm.provider === 'openai' ? usage.input_tokens : usage.prompt_tokens;
  const outputTokens = llm.provider === 'openai' ? usage.output_tokens : usage.completion_tokens;
  if (
    typeof inputTokens !== 'number' ||
    typeof outputTokens !== 'number' ||
    !Number.isSafeInteger(inputTokens) ||
    !Number.isSafeInteger(outputTokens) ||
    inputTokens < 0 ||
    outputTokens <= 0
  ) {
    throw new Error('inference provider malformed usage');
  }
  return { inputTokens, outputTokens };
}
