/**
 * Provider-abstracted LLM gateway. Fixed endpoint per provider enum: no
 * arbitrary base URL, no redirects, each provider billed only with its own
 * key. Usage passes through unvalidated — metering callers enforce numerics.
 */
export type LlmConfig = { provider: 'openai' | 'heurist'; apiKey: string };

export function resolveLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmConfig {
  const provider = env.LLM_PROVIDER?.trim() || 'openai';
  if (provider !== 'openai' && provider !== 'heurist') throw new Error('LLM_PROVIDER must be openai or heurist');
  const keyName = provider === 'heurist' ? 'HEURIST_API_TOKEN' : 'OPENAI_API_KEY';
  const apiKey = env[keyName]?.trim();
  if (!apiKey) throw new Error(`${keyName} is required for the selected LLM provider`);
  return { provider, apiKey };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const OPENAI_URL = 'https://api.openai.com/v1/responses';
const HEURIST_URL = 'https://llm-gateway.heurist.xyz/v1/chat/completions';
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
  openaiText?: object
): Promise<{ text: string; usage: unknown }> {
  const payload =
    llm.provider === 'heurist'
      ? { model, messages: [{ role: 'user', content: input }], max_tokens: maxTokens, stream: false }
      : { model, input, max_output_tokens: maxTokens, store: false, ...(openaiText ? { text: openaiText } : {}) };
  const url = llm.provider === 'heurist' ? HEURIST_URL : OPENAI_URL;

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

  if (llm.provider === 'heurist') {
    if (!Array.isArray(body.choices)) throw new Error('llm provider malformed choices');
    const first = body.choices[0];
    if (!isRecord(first)) throw new Error('llm provider malformed choice');
    if (first.finish_reason !== 'stop') throw new Error('llm output incomplete or refused');
    if (!isRecord(first.message)) throw new Error('llm provider malformed message');
    if (first.message.role !== 'assistant') throw new Error('llm response role invalid');
    // Fail closed on refusals or tool-call payloads even when finish is stop.
    if (first.message.refusal) throw new Error('llm output refused');
    if (first.message.tool_calls !== null && first.message.tool_calls !== undefined) {
      throw new Error('llm output non-text');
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
