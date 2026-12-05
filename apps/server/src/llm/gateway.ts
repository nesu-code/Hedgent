/**
 * Provider-abstracted LLM gateway. Fixed endpoint per provider enum: no
 * arbitrary base URL, no redirects, each provider billed only with its own
 * key. Usage passes through unvalidated — metering callers enforce numerics.
 */
import { isRecord } from '../lib/guards.js';
export type LlmConfig = {
  provider: 'openai' | 'heurist' | 'tokenrouter';
  apiKey: string;
  maxOutputTokens?: number;
};

const PROVIDERS = {
  openai: { key: 'OPENAI_API_KEY', url: 'https://api.openai.com/v1/responses' },
  heurist: { key: 'HEURIST_API_TOKEN', url: 'https://llm-gateway.heurist.xyz/v1/chat/completions' },
  tokenrouter: { key: 'TOKENROUTER_API_KEY', url: 'https://api.tokenrouter.com/v1/chat/completions' },
} as const;

export function resolveLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmConfig {
  const provider = env.LLM_PROVIDER?.trim() || 'openai';
  if (provider !== 'openai' && provider !== 'heurist' && provider !== 'tokenrouter') {
    throw new Error('LLM_PROVIDER must be openai, heurist, or tokenrouter');
  }
  const keyName = PROVIDERS[provider].key;
  const apiKey = env[keyName]?.trim();
  if (!apiKey) throw new Error(`${keyName} is required for the selected LLM provider`);
  const rawLimit = env.LLM_MAX_OUTPUT_TOKENS?.trim();
  if (!rawLimit) return { provider, apiKey };
  const maxOutputTokens = Number(rawLimit);
  if (!/^[1-9]\d*$/.test(rawLimit) || !Number.isSafeInteger(maxOutputTokens)) {
    throw new Error('LLM_MAX_OUTPUT_TOKENS must be a positive safe integer');
  }
  return { provider, apiKey, maxOutputTokens };
}

const DEADLINE_MS = 30_000;

/**
 * One fixed-shape completion request. `openaiText` is the optional structured
 * output format, applied only inside the OpenAI branch — Heurist is never sent
 * undocumented response_format/tools fields.
 */
export async function requestLlm(
  llm: LlmConfig,
  model: string,
  input: string,
  maxTokens: number,
  fetcher: typeof fetch = fetch,
  openaiText?: object,
  options: { reasoningEffort?: 'low' } = {}
): Promise<{ text: string; usage: unknown }> {
  const chat = llm.provider !== 'openai';
  // GLM-5.3-Flash counts mandatory reasoning against the completion limit.
  const needsReasoningRoom = llm.provider === 'tokenrouter' && model === 'z-ai/glm-5.3-flash';
  const budget = llm.maxOutputTokens ?? (needsReasoningRoom ? Math.max(maxTokens, 512) : maxTokens);
  const payload = chat
    ? {
        model, messages: [{ role: 'user', content: input }], max_tokens: budget, stream: false,
        // TokenRouter honours reasoning_effort; measured on GLM-5.3-Flash: ~1,000 reasoning tokens -> ~60 at 'low'.
        ...(options.reasoningEffort && llm.provider === 'tokenrouter' ? { reasoning_effort: options.reasoningEffort } : {}),
      }
    : { model, input, max_output_tokens: budget, store: false, ...(openaiText ? { text: openaiText } : {}) };
  const url = PROVIDERS[llm.provider].url;

  const response = await fetcher(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${llm.apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    redirect: 'error',
    signal: AbortSignal.timeout(DEADLINE_MS),
  });
  if (!response.ok) throw new Error('llm provider error');
  const body: unknown = await response.json();
  if (!isRecord(body)) throw new Error('llm provider malformed response');

  if (chat) {
    if (!Array.isArray(body.choices)) throw new Error('llm provider malformed choices');
    const first = body.choices[0];
    if (!isRecord(first)) throw new Error('llm provider malformed choice');
    if (first.finish_reason !== 'stop') throw new Error('llm output incomplete or refused');
    if (!isRecord(first.message)) throw new Error('llm provider malformed message');
    if (first.message.role !== 'assistant') throw new Error('llm response role invalid');
    // Fail closed on refusals or tool-call payloads even when finish is stop.
    if (first.message.refusal) throw new Error('llm output refused');
    const toolCalls = first.message.tool_calls;
    if (toolCalls !== null && toolCalls !== undefined) {
      // Empty arrays are normal for plain-text answers on some chat APIs;
      // anything else is non-text output and fails closed.
      if (!Array.isArray(toolCalls) || toolCalls.length > 0) throw new Error('llm output non-text');
    }
    const content = first.message.content;
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new Error('llm output empty');
    }
    return { text: content, usage: body.usage };
  }

  if (body.status !== 'completed') throw new Error('llm provider incomplete');
  if (!Array.isArray(body.output)) throw new Error('llm provider malformed output');
  for (const item of body.output) {
    if (!isRecord(item) || item.type !== 'message' || !Array.isArray(item.content)) continue;
    for (const part of item.content) {
      if (isRecord(part) && part.type === 'output_text' && typeof part.text === 'string' && part.text.trim().length > 0) {
        return { text: part.text, usage: body.usage };
      }
    }
  }
  throw new Error('llm provider empty output');
}
