import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createH100Feed, parseRunpod, parseShadeform, parseVast, parseVerda, readH100 } from '../src/benchmark/gpu-feed.js';
import { computeIndexE6, createSnapshot, parseManifest } from '../src/benchmark/index.js';

test('source parsers reduce each provider to one per-GPU hourly price', () => {
  assert.equal(parseVast({ offers: [{ dph_total: 2, num_gpus: 1 }, { dph_total: 6, num_gpus: 2 }, { dph_total: 4, num_gpus: 1 }] }), 3);
  assert.equal(parseRunpod({ data: { gpuTypes: [{ communityPrice: 2.69 }] } }), 2.69);
  assert.equal(parseVerda([{ gpu: { description: '2x H100 SXM5 80GB' }, spot_price: 5.5 }, { gpu: { description: '1x H100 SXM5 80GB' }, spot_price: 2.78 }]), 2.78);
  assert.equal(parseShadeform({ instance_types: [
    { configuration: { gpu_type: 'H100', num_gpus: 8 }, hourly_price: 2400 },
    { configuration: { gpu_type: 'A100', num_gpus: 1 }, hourly_price: 100 },
    { configuration: { gpu_type: 'H100', num_gpus: 1 }, hourly_price: 310 },
  ] }), 3.05);
  assert.throws(() => parseRunpod({ data: { gpuTypes: [{ communityPrice: 99 }] } }), /out of bounds/);
});

function fakeFetch(failing: string[]): typeof fetch {
  const bodies: Record<string, unknown> = {
    'console.vast.ai': { offers: [{ dph_total: 3.8, num_gpus: 1 }] },
    'api.runpod.io': { data: { gpuTypes: [{ communityPrice: 2.69 }] } },
    'api.datacrunch.io': [{ gpu: { description: '1x H100 SXM5 80GB' }, spot_price: 2.78 }],
    'api.shadeform.ai': { instance_types: [{ configuration: { gpu_type: 'H100', num_gpus: 1 }, hourly_price: 313 }] },
  };
  return (async (url: RequestInfo | URL) => {
    const host = new URL(String(url)).host;
    if (failing.includes(host)) return new Response('down', { status: 503 });
    return new Response(JSON.stringify(bodies[host]), { status: 200 });
  }) as typeof fetch;
}

test('composite is the median of answering sources, and needs a quorum of 3', async () => {
  const all = await readH100(fakeFetch([]));
  assert.equal(all.gpuHourlyMicros, '2955000'); // median of 2.69, 2.78, 3.13, 3.8
  assert.equal(all.quotes.length, 4);
  const three = await readH100(fakeFetch(['console.vast.ai']));
  assert.equal(three.gpuHourlyMicros, '2780000');
  assert.deepEqual(three.failures, ['vast: vast: HTTP 503']);
  await assert.rejects(() => readH100(fakeFetch(['console.vast.ai', 'api.runpod.io'])), /only 2 of 4/);
});

const GPU_MANIFEST = {
  v: 2, llmPercent: 0, seriesId: 'h100-test', mode: 'live', modelSku: 'unused', llmSource: 'https://example.com/l',
  gpuSku: 'H100 SXM composite', gpuSource: 'https://example.com/g', inputTokens: 1000, outputTokens: 500,
  baselineInputRateMicros: '1', baselineOutputRateMicros: '1', baselineGpuHourlyMicros: '2955000',
  expiry: 2_000_000_000, observationWindowSeconds: 600, maxAgeSeconds: 1800, lowerE6: '90000000', upperE6: '110000000',
};

test('a v2 GPU-only series indexes purely on the GPU price and records each source', () => {
  const manifest = parseManifest(GPU_MANIFEST);
  const obs = { observedAt: 1_900_000_000, sourceObservedAt: 1_900_000_000, inputRateMicros: '1', outputRateMicros: '1', gpuHourlyMicros: '3250500',
    gpuQuotes: [{ source: 'vast', micros: '3250500' }] };
  assert.equal(computeIndexE6(manifest, obs), '110000000');
  const snap = createSnapshot(manifest, obs, 1_900_000_010);
  const canon = JSON.parse(snap.canonicalSnapshot);
  assert.deepEqual(canon.weights, { inputTokens: 1000, outputTokens: 500, llmPercent: 0, gpuPercent: 100 });
  assert.equal(canon.retrieval, 'public-api-median');
  assert.deepEqual(canon.observation.gpuQuotes, [{ source: 'vast', micros: '3250500' }]);
  assert.throws(() => parseManifest({ ...GPU_MANIFEST, llmPercent: 101 }), /llmPercent/);
  assert.throws(() => parseManifest({ ...GPU_MANIFEST, v: 1 }), /unexpected keys/);
});

test('streaming feed reuses a failed source briefly and publishes a rolling median', async () => {
  let t = 1_000;
  let failing: string[] = [];
  let vast = 3.8;
  const fetcher = (async (url: RequestInfo | URL) => {
    const host = new URL(String(url)).host;
    if (failing.includes(host)) return new Response('down', { status: 503 });
    const bodies: Record<string, unknown> = {
      'console.vast.ai': { offers: [{ dph_total: vast, num_gpus: 1 }] },
      'api.runpod.io': { data: { gpuTypes: [{ communityPrice: 2.69 }] } },
      'api.datacrunch.io': [{ gpu: { description: '1x H100 SXM5 80GB' }, spot_price: 2.78 }],
      'api.shadeform.ai': { instance_types: [{ configuration: { gpu_type: 'H100', num_gpus: 1 }, hourly_price: 313 }] },
    };
    return new Response(JSON.stringify(bodies[host]));
  }) as typeof fetch;
  const read = createH100Feed({ fetcher, clock: () => t, sourceTtlSeconds: 600, windowSeconds: 300 });

  assert.equal((await read()).gpuHourlyMicros, '2955000');
  failing = ['console.vast.ai']; t += 60;
  const cached = await read();
  assert.ok(cached.quotes.some((q) => q.source === 'vast:cached'));
  assert.equal(cached.gpuHourlyMicros, '2955000'); // no swing from one failed API
  failing = []; vast = 2.0; t += 60;
  assert.equal((await read()).gpuHourlyMicros, '2955000'); // one low print is outvoted by the window
  t += 400; // window rolls past the old readings
  assert.equal((await read()).gpuHourlyMicros, '2735000');
  failing = ['console.vast.ai', 'api.runpod.io']; t += 700; // cached values expired
  await assert.rejects(() => read(), /usable/);
});
