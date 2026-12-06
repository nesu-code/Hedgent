import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveLlmConfig, type LlmConfig } from '../src/llm/gateway.js';
import { runFixedInference } from '../src/inference/fixed.js';
import { DECISION_ATTEMPTS, decideSide } from '../src/agent/decision.js';
import { resolveInferenceConfig } from '../src/config.js';

const HEURIST: LlmConfig = { provider: 'heurist', apiKey: 'test-heurist-key' };
const OPENAI: LlmConfig = { provider: 'openai', apiKey: 'test-openai-key' };

interface Captured {
  url: string;
  authorization: string | null;
  body: Record<string, unknown>;
}

function fakeFetcher(responseBody: unknown, status = 200): { fetcher: typeof fetch; calls: Captured[] } {
  const calls: Captured[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      authorization: new Headers(init?.headers).get('authorization'),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    return new Response(JSON.stringify(responseBody), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { fetcher, calls };
}

function heuristBody(overrides: Record<string, unknown> = {}) {
  return {
    choices: [
      {
        finish_reason: 'stop',
        message: { role: 'assistant', content: 'Fixed pricing needs cost visibility.' },
      },
    ],
    usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
    ...overrides,
  };
}

function openaiResponsesBody(overrides: Record<string, unknown> = {}) {
  return {
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: 'sample text' }] }],
    usage: { input_tokens: 30, output_tokens: 12 },
    ...overrides,
  };
}

const decisionInput = {
  mode: 'live' as const,
  indexE6: '1000000',
  lowerE6: '800000',
  upperE6: '1200000',
  longQuoteAvailable: true,
  shortQuoteAvailable: false,
};

test('heurist inference: exact endpoint/body/auth, usage maps prompt/completion tokens', async () => {
  const { fetcher, calls } = fakeFetcher(heuristBody());
  const usage = await runFixedInference('mistralai/mistral-small-24b-instruct', HEURIST, fetcher);
  assert.deepEqual(usage, { inputTokens: 20, outputTokens: 10 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://llm-gateway.heurist.xyz/v1/chat/completions');
  assert.equal(calls[0].authorization, 'Bearer test-heurist-key');
  assert.equal(calls[0].body.model, 'mistralai/mistral-small-24b-instruct');
  assert.ok(Array.isArray(calls[0].body.messages), 'chat completions shape');
  assert.equal(calls[0].body.stream, false);
  assert.ok(!('input' in calls[0].body), 'no responses-api fields');
  assert.equal(calls[0].body.max_tokens, 128);
  assert.ok(!('text' in calls[0].body), 'no response_format sent to heurist');
  assert.ok(!('response_format' in calls[0].body));
  assert.ok(!('tools' in calls[0].body));
});

test('heurist inference rejects missing usage, zero output tokens, truncated finish', async () => {
  const noUsage = fakeFetcher({ ...heuristBody(), usage: null });
  await assert.rejects(() => runFixedInference('m', HEURIST, noUsage.fetcher), /usage/);

  const zeroOut = fakeFetcher(heuristBody({ usage: { prompt_tokens: 5, completion_tokens: 0 } }));
  await assert.rejects(() => runFixedInference('m', HEURIST, zeroOut.fetcher), /usage/);

  const truncated = fakeFetcher({
    choices: [{ finish_reason: 'length', message: { role: 'assistant', content: 'cut off mid' } }],
    usage: { prompt_tokens: 5, completion_tokens: 128 },
  });
  await assert.rejects(() => runFixedInference('m', HEURIST, truncated.fetcher), /incomplete|refused/);

  const empty = fakeFetcher({
    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '   ' } }],
    usage: { prompt_tokens: 5, completion_tokens: 1 },
  });
  await assert.rejects(() => runFixedInference('m', HEURIST, empty.fetcher), /empty/);
});

test('heurist decision fails closed on refusal payload even with stop finish', async () => {
  const refusal = fakeFetcher({
    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"side":"HOLD","reason":"x"}', refusal: 'cannot comply' } }],
  });
  await assert.rejects(() => decideSide(decisionInput, 'm', HEURIST, refusal.fetcher), /refused/);

  const toolCalls = fakeFetcher({
    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{}', tool_calls: [{ id: 'x' }] } }],
  });
  await assert.rejects(() => decideSide(decisionInput, 'm', HEURIST, toolCalls.fetcher), /non-text/);
});

test('heurist decision parses valid enum/reason without usage; rejects invalid enum and extra keys', async () => {
  const valid = fakeFetcher({
    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"side":"LONG","reason":"costs trending up"}' } }],
    // no usage at all — the decision seam never meters
  });
  const result = await decideSide(decisionInput, 'm', HEURIST, valid.fetcher);
  assert.deepEqual(result, { side: 'LONG', reason: 'costs trending up' });

  const badEnum = fakeFetcher({
    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"side":"MAYBE","reason":"x"}' } }],
  });
  await assert.rejects(() => decideSide(decisionInput, 'm', HEURIST, badEnum.fetcher), /side/);

  const extraKeys = fakeFetcher({
    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"side":"LONG","reason":"x","confidence":0.9}' } }],
  });
  await assert.rejects(() => decideSide(decisionInput, 'm', HEURIST, extraKeys.fetcher), /exactly/);

  const blankReason = fakeFetcher({
    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"side":"HOLD","reason":"   "}' } }],
  });
  await assert.rejects(() => decideSide(decisionInput, 'm', HEURIST, blankReason.fetcher), /reason/);
});

test('allowedSide: opposite side becomes HOLD with a reason, never the opposite order', async () => {
  const model = (side: string) =>
    fakeFetcher({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: `{"side":"${side}","reason":"model view"}` } }] });
  const input = { ...decisionInput, allowedSide: 'LONG' as const };
  const opposite = await decideSide(input, 'm', HEURIST, model('SHORT').fetcher);
  assert.equal(opposite.side, 'HOLD');
  assert.match(opposite.reason, /SHORT.*LONG.*HOLD/);
  assert.deepEqual(await decideSide(input, 'm', HEURIST, model('LONG').fetcher), { side: 'LONG', reason: 'model view' });
  assert.equal((await decideSide(input, 'm', HEURIST, model('HOLD').fetcher)).side, 'HOLD');
  assert.equal((await decideSide(decisionInput, 'm', HEURIST, model('SHORT').fetcher)).side, 'SHORT', 'unchanged without allowedSide');
});

test('allowedSide is stated in the prompt only when set', async () => {
  const sent: string[] = [];
  const f: typeof fetch = async (_u, init) => {
    sent.push(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"side":"HOLD","reason":"x"}' } }] }), { status: 200 });
  };
  await decideSide({ ...decisionInput, allowedSide: 'SHORT' }, 'm', HEURIST, f);
  await decideSide(decisionInput, 'm', HEURIST, f);
  assert.match(sent[0]!, /only SHORT or HOLD/);
  assert.doesNotMatch(sent[1]!, /only SHORT or HOLD/);
});

test('openai inference and decision keep /v1/responses shape, metering fields, structured format on decision', async () => {
  const inf = fakeFetcher(openaiResponsesBody());
  const usage = await runFixedInference('gpt-test', OPENAI, inf.fetcher);
  assert.deepEqual(usage, { inputTokens: 30, outputTokens: 12 });
  assert.equal(inf.calls[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(inf.calls[0].authorization, 'Bearer test-openai-key');
  assert.ok(!('messages' in inf.calls[0].body), 'no chat-completions shape for openai');
  assert.equal(inf.calls[0].body.store, false);
  assert.equal(inf.calls[0].body.max_output_tokens, 128);

  const dec = fakeFetcher(openaiResponsesBody({
    output: [{ type: 'message', content: [{ type: 'output_text', text: '{"side":"HOLD","reason":"no usable quote"}' }] }],
  }));
  const result = await decideSide(decisionInput, 'gpt-test', OPENAI, dec.fetcher);
  assert.equal(result.side, 'HOLD');
  const text = dec.calls[0].body.text as Record<string, unknown> | undefined;
  assert.ok(text && typeof text === 'object', 'structured format passed for openai decision');
  const format = text.format as Record<string, unknown>;
  assert.equal(format.type, 'json_schema');
  assert.equal(format.name, 'hedge_decision');
});

test('resolveLlmConfig: exact env, own key only, no cross fallback, unsupported rejected', () => {
  assert.deepEqual(resolveLlmConfig({ OPENAI_API_KEY: 'k1' }), { provider: 'openai', apiKey: 'k1' });
  assert.deepEqual(
    resolveLlmConfig({ LLM_PROVIDER: 'heurist', HEURIST_API_TOKEN: 'k2', OPENAI_API_KEY: 'k1' }),
    { provider: 'heurist', apiKey: 'k2' },
    'heurist uses its own key even when an openai key is present'
  );
  assert.throws(() => resolveLlmConfig({ LLM_PROVIDER: 'heurist', OPENAI_API_KEY: 'k1' }), /HEURIST_API_TOKEN/);
  assert.throws(() => resolveLlmConfig({ LLM_PROVIDER: 'openai', HEURIST_API_TOKEN: 'k2' }), /OPENAI_API_KEY/);
  assert.throws(() => resolveLlmConfig({ LLM_PROVIDER: 'anthropic', OPENAI_API_KEY: 'k1' }), /openai, heurist, or tokenrouter/);
});

test('inference config stays disabled with only LLM settings present', () => {
  const env = {
    OPENAI_API_KEY: 'k',
    LLM_PROVIDER: 'heurist',
    HEURIST_API_TOKEN: 'h',
  };
  assert.equal(resolveInferenceConfig(env), null, 'provider keys alone never activate the payment route');
});

const TOKENROUTER: LlmConfig = { provider: 'tokenrouter', apiKey: 'test-tokenrouter-key' };
const TR_MODEL = 'deepseek/deepseek-v4.1-flash-1017-free';

test('tokenrouter config: own key only, no cross fallback', () => {
  assert.deepEqual(
    resolveLlmConfig({ LLM_PROVIDER: 'tokenrouter', TOKENROUTER_API_KEY: 'k3', OPENAI_API_KEY: 'k1', HEURIST_API_TOKEN: 'k2' }),
    { provider: 'tokenrouter', apiKey: 'k3' }
  );
  assert.throws(() => resolveLlmConfig({ LLM_PROVIDER: 'tokenrouter', OPENAI_API_KEY: 'k1' }), /TOKENROUTER_API_KEY/);
  assert.throws(() => resolveLlmConfig({ LLM_PROVIDER: 'openai', TOKENROUTER_API_KEY: 'k3' }), /OPENAI_API_KEY/);
});

test('tokenrouter inference: exact model/url/auth, usage maps, empty tool_calls tolerated', async () => {
  const { fetcher, calls } = fakeFetcher({
    choices: [
      {
        finish_reason: 'stop',
        message: { role: 'assistant', content: 'Track costs to price fixed services.', tool_calls: [] },
      },
    ],
    usage: { prompt_tokens: 24, completion_tokens: 11, total_tokens: 35 },
  });
  const usage = await runFixedInference(TR_MODEL, TOKENROUTER, fetcher);
  assert.deepEqual(usage, { inputTokens: 24, outputTokens: 11 });
  assert.equal(calls[0].url, 'https://api.tokenrouter.com/v1/chat/completions');
  assert.equal(calls[0].authorization, 'Bearer test-tokenrouter-key');
  assert.equal(calls[0].body.model, TR_MODEL, 'exact requested model, never substituted');
  assert.equal(calls[0].body.stream, false);
  assert.equal(calls[0].body.max_tokens, 128, 'non-GLM models keep the inference default');
  assert.ok(!('text' in calls[0].body) && !('response_format' in calls[0].body) && !('tools' in calls[0].body));

  const missingUsage = fakeFetcher({
    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }],
  });
  await assert.rejects(() => runFixedInference(TR_MODEL, TOKENROUTER, missingUsage.fetcher), /usage/);

  const nonemptyCalls = fakeFetcher({
    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok', tool_calls: [{ id: 'c1' }] } }],
    usage: { prompt_tokens: 5, completion_tokens: 3 },
  });
  await assert.rejects(() => runFixedInference(TR_MODEL, TOKENROUTER, nonemptyCalls.fetcher), /non-text/);
});

test('tokenrouter decision: strict JSON from chat shape, no openai format sent', async () => {
  const { fetcher, calls } = fakeFetcher({
    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"side":"SHORT","reason":"costs falling"}' } }],
  });
  const result = await decideSide(decisionInput, TR_MODEL, TOKENROUTER, fetcher);
  assert.deepEqual(result, { side: 'SHORT', reason: 'costs falling' });
  assert.equal(calls[0].body.model, TR_MODEL);
  assert.ok(!('text' in calls[0].body), 'no openai structured format on chat providers');
});

const GLM = 'z-ai/glm-5.3-flash';

test('TokenRouter GLM reserves output tokens for reasoning without accepting truncation', async () => {
  const { fetcher, calls } = fakeFetcher(heuristBody());
  const usage = await runFixedInference(GLM, TOKENROUTER, fetcher);
  assert.deepEqual(usage, { inputTokens: 20, outputTokens: 10 });
  assert.equal(calls[0].body.model, GLM);
  assert.equal(calls[0].body.max_tokens, 512, 'reasoning tokens count toward the completion limit');

  const decisionFetcher = fakeFetcher({
    choices: [
      { finish_reason: 'stop', message: { role: 'assistant', content: '{"side":"HOLD","reason":"No safe quote"}' } },
    ],
  });
  const decision = await decideSide(decisionInput, GLM, TOKENROUTER, decisionFetcher.fetcher);
  assert.deepEqual(decision, { side: 'HOLD', reason: 'No safe quote' });
  assert.equal(decisionFetcher.calls[0].body.model, GLM);
  assert.equal(decisionFetcher.calls[0].body.max_tokens, 3000, 'decisions get reasoning headroom regardless of the inference limit');
  assert.equal(decisionFetcher.calls[0].body.reasoning_effort, 'low', 'decisions ask TokenRouter for low reasoning effort');
  assert.ok(!('reasoning_effort' in calls[0].body), 'inference requests are unchanged');

  const truncated = fakeFetcher({
    choices: [
      {
        finish_reason: 'length',
        message: { role: 'assistant', content: null, reasoning_content: 'chain of thought...' },
      },
    ],
    usage: { prompt_tokens: 28, completion_tokens: 512 },
  });
  await assert.rejects(() => runFixedInference(GLM, TOKENROUTER, truncated.fetcher), /incomplete/);
});

test('LLM_MAX_OUTPUT_TOKENS override applies to inference and decisions', async () => {
  const llm = resolveLlmConfig({ LLM_PROVIDER: 'tokenrouter', TOKENROUTER_API_KEY: 'fake', LLM_MAX_OUTPUT_TOKENS: '640' });
  assert.equal(llm.maxOutputTokens, 640);

  const { fetcher, calls } = fakeFetcher(heuristBody());
  await runFixedInference(GLM, llm, fetcher);
  assert.equal(calls[0].body.max_tokens, 640, 'explicit override beats the GLM reasoning default');

  for (const bad of ['0', '12.5', '99999999999999999999999']) {
    assert.throws(
      () => resolveLlmConfig({ LLM_PROVIDER: 'tokenrouter', TOKENROUTER_API_KEY: 'fake', LLM_MAX_OUTPUT_TOKENS: bad }),
      /positive safe integer/,
      `rejects ${bad}`
    );
  }
});

test('decision retries a truncated reply, then returns the first valid decision', async () => {
  const replies = [
    { choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '{"side":"LO' } }] },
    { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"side":"LONG","reason":"costs rising"}' } }] },
  ];
  let calls = 0;
  const fetcher = (async () => new Response(JSON.stringify(replies[calls++]), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })) as typeof fetch;
  const result = await decideSide(decisionInput, 'm', HEURIST, fetcher);
  assert.deepEqual(result, { side: 'LONG', reason: 'costs rising' });
  assert.equal(calls, 2);
});

test('decision gives up after a fixed number of attempts and surfaces the last error', async () => {
  const bad = fakeFetcher(heuristBody({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"side":"MAYBE","reason":"x"}' } }] }));
  await assert.rejects(() => decideSide(decisionInput, 'm', HEURIST, bad.fetcher), /side/);
  assert.equal(bad.calls.length, DECISION_ATTEMPTS);
});

test('decision prompt carries market signals only when supplied', async () => {
  const body = { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"side":"HOLD","reason":"edge too wide"}' } }] };
  const plain = fakeFetcher(body);
  await decideSide(decisionInput, 'm', HEURIST, plain.fetcher);
  assert.doesNotMatch(JSON.stringify(plain.calls[0].body), /of the band/);

  const rich = fakeFetcher(body);
  const signals = {
    bandPositionPct: 62, trendBps: 180, volatilityBps: 40, secondsToExpiry: 900, fairLongMicros: 620_000,
    fairShortMicros: 380_000, longEdgeMicros: 15_000, shortEdgeMicros: null, observationCount: 12, budgetRemainingMicros: 2_000_000,
  };
  await decideSide({ ...decisionInput, signals }, 'm', HEURIST, rich.fetcher);
  const sent = JSON.stringify(rich.calls[0].body);
  assert.match(sent, /62% of the band/);
  assert.match(sent, /Trend over the window: 180 bps/);
});

test('decision prompt carries the perp line only when supplied, and the schema is unchanged', async () => {
  const body = { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"side":"HOLD","reason":"flat"}' } }] };
  const plain = fakeFetcher(body);
  await decideSide(decisionInput, 'm', HEURIST, plain.fetcher);
  assert.doesNotMatch(JSON.stringify(plain.calls[0].body), /Perp positioning/);

  const withPerp = fakeFetcher(body);
  const perp = { coin: 'BTC', fundingPerHour: 0.000013, fundingPctPerHour: 0.0013, fundingPctAnnualised: 11.388, openInterestUsd: 2.26e9, markOracleGapPct: 0.01 };
  const result = await decideSide({ ...decisionInput, perp }, 'm', HEURIST, withPerp.fetcher);
  assert.match(JSON.stringify(withPerp.calls[0].body), /Perp positioning \(Hyperliquid BTC\): funding \+0\.0013%\/h/);
  assert.deepEqual(result, { side: 'HOLD', reason: 'flat' });
});
