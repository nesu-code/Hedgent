/**
 * Operator CLI: create and list a tradable market.
 *
 *   tsx src/cli/market-create.ts [--duration 300] [--band 20] [--pairs 5] [--series <id>]
 *                                [--mode replay|live] [--in 75000] [--out 250000] [--gpu 1000000] [--source-at <unix>]
 *
 * The reading (micro-USD per 1M tokens / per GPU hour) becomes the series
 * baseline, so every market opens at index 100. Defaults are the TokenRouter
 * z-ai/glm-5.3-flash effective price recorded on 2026-12-06; there is no live
 * GPU feed, so that leg is held at its baseline and labeled as such.
 */
import type { Hex } from 'viem';
import { resolvePublicOrigin } from '../config.js';
import { bandAround, createMarket } from '../market/create.js';
import { fail, openOperatorDb, requiredEnv } from './common.js';

const DEFAULT_READING = { input: '75000', output: '250000', gpu: '1000000', sourceAt: 1796493691 };

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

function intFlag(name: string, fallback: number): number {
  const raw = flag(name);
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) fail(`--${name} must be a non-negative integer`);
  return Number(raw);
}

async function main(): Promise<void> {
  const env = process.env;
  const duration = intFlag('duration', 300);
  if (duration < 120) fail('--duration must be at least 120 seconds (deploy + inventory take ~1 minute)');
  const mode = flag('mode') ?? 'replay';
  if (mode !== 'live' && mode !== 'replay') fail('--mode must be live or replay');
  const seriesId = flag('series') ?? `mkt-${Math.floor(Date.now() / 1000)}`;

  const market = await createMarket(
    openOperatorDb(env),
    env,
    resolvePublicOrigin(requiredEnv(env, 'HEDGENT_PUBLIC_ORIGIN')),
    { publisherKey: requiredEnv(env, 'PUBLISHER_PRIVATE_KEY') as Hex, makerKey: requiredEnv(env, 'MAKER_PRIVATE_KEY') as Hex },
    {
      seriesId,
      durationSeconds: duration,
      ...bandAround(intFlag('band', 20)),
      makerPairs: BigInt(intFlag('pairs', 5)),
      reading: {
        inputRateMicros: flag('in') ?? DEFAULT_READING.input,
        outputRateMicros: flag('out') ?? DEFAULT_READING.output,
        gpuHourlyMicros: flag('gpu') ?? DEFAULT_READING.gpu,
        sourceObservedAt: intFlag('source-at', DEFAULT_READING.sourceAt),
      },
      labels: {
        mode,
        modelSku: 'TokenRouter z-ai/glm-5.3-flash effective price (operator-recorded)',
        llmSource: 'https://www.tokenrouter.com/models/z-ai/glm-5.3-flash/',
        gpuSku: 'GPU leg held at baseline (no live GPU feed)',
        gpuSource: 'https://github.com/nesu-code/Hedgent',
      },
    },
    (step, detail) => console.error(`market-create: ${step} ${detail === undefined ? '' : JSON.stringify(detail)}`),
  );
  console.log(JSON.stringify({ address: market.address, seriesId: market.seriesId, expiry: market.expiry, settlementDeadline: market.settlementDeadline }));
}

main().catch((err) => fail(err instanceof Error ? err.message : 'unexpected error'));
