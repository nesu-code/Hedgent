/**
 * Fixed, bounded provider call for the demo inference job. The prompt is not
 * user-provided and never contains secrets. Only usage numbers are returned:
 * the paid artifact is completed metered work, not the free text.
 */

export interface InferenceUsage {
  inputTokens: number;
  outputTokens: number;
}

const PROVIDER_DEADLINE_MS = 30_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function runFixedInference(
  model: string,
  apiKey: string,
  fetcher: typeof fetch = fetch
): Promise<InferenceUsage> {
  const response = await fetcher('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      input: 'In one sentence, summarize why a fixed-price AI service should track inference costs.',
      max_output_tokens: 128,
      store: false,
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(PROVIDER_DEADLINE_MS),
  });
  if (!response.ok) throw new Error('inference provider error');
  const body: unknown = await response.json();
  if (!isRecord(body)) throw new Error('inference provider malformed response');
  if (body.status !== 'completed') throw new Error('inference provider incomplete');

  if (!Array.isArray(body.output)) throw new Error('inference provider malformed output');
  const hasText = body.output.some(
    (item) =>
      isRecord(item) &&
      item.type === 'message' &&
      Array.isArray(item.content) &&
      item.content.some(
        (part) =>
          isRecord(part) && part.type === 'output_text' && typeof part.text === 'string' && part.text.length > 0
      )
  );
  if (!hasText) throw new Error('inference provider empty output');

  if (!isRecord(body.usage)) throw new Error('inference provider malformed usage');
  const { input_tokens: inputTokens, output_tokens: outputTokens } = body.usage;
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
