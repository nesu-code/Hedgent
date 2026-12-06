/**
 * Autonomous hedger loop. It watches every open market and, on its own
 * cadence, runs one full cycle per market: buy the current index snapshot and
 * pay for inference over x402, ask the model for a decision on live signals,
 * and fill within hard caps.
 *
 *   tsx src/cli/agent.ts [--once] [--interval 120] [--cooldown 600]
 *
 * It composes the audited one-shot commands (`buy-snapshot`, `pay-inference`, `market hedge`,
 * `market reconcile`) as child processes, exactly like the keeper does, so every
 * guard they enforce still holds: the budget lock, HCS-anchored decisions,
 * exactly-once fills and fail-closed reconciliation. The loop adds only the
 * schedule, quote fetching and a USDC allowance capped at one order.
 *
 * Env: the `market hedge` variables, the `buy-snapshot` variables (SNAPSHOT_BUYER_ID
 * must be the hedger account) and HEDGENT_PUBLIC_ORIGIN (API for quotes and sales).
 * A market is skipped inside its last 2 minutes and for --cooldown seconds after
 * each attempt, which also bounds how much data and inference the agent buys.
 */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWalletClient, http, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';
import { latestAnchoredSnapshot } from '../benchmark/store.js';
import { ERC20_ABI, EXPECTED_COLLATERAL_EVM, HASHIO_RPC_URL, parsePrivateKey, publicClient } from '../chain/market.js';
import { resolveDbPath, resolvePublicOrigin } from '../config.js';
import { listMarkets, type MarketRecord } from '../market/store.js';
import { bandWidthIndexPoints, exposureKey, exposureSide, loadExposures, remainingUnits, targetUnits, type Exposure } from '../agent/exposure.js';
import { hedgedUnitsOpen, listKindMarkets } from '../agent/runway.js';
import { fail, nowSeconds, openOperatorDb, positiveIntEnv, requiredEnv } from './common.js';

const CLI_DIR = path.dirname(fileURLToPath(import.meta.url));
const TSX = path.resolve(CLI_DIR, '../../node_modules/.bin/tsx');
const STOP_BEFORE_EXPIRY_SECONDS = 120;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function log(message: string, detail?: unknown) {
  console.log(`[${new Date().toISOString()}] ${message}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`);
}

function runCli(script: string, args: string[], extraEnv: Record<string, string> = {}): { ok: boolean; out: string } {
  const r = spawnSync(TSX, [path.join(CLI_DIR, `${script}.ts`), ...args], {
    env: { ...process.env, ...extraEnv },
    encoding: 'utf8',
  });
  return { ok: r.status === 0, out: (r.status === 0 ? r.stdout : r.stderr).trim().split('\n').pop() ?? '' };
}

/** Retry a CLI that legitimately reports "not yet" (mirror indexing, pending receipts). */
async function runUntil(script: string, args: string[], extraEnv: Record<string, string>, done: (out: string) => boolean, tries = 12) {
  let last = { ok: false, out: '' };
  for (let i = 0; i < tries; i++) {
    last = runCli(script, args, extraEnv);
    if (last.ok && done(last.out)) return last;
    await sleep(5000);
  }
  return last;
}

/** Keep the market's USDC allowance at one order's cap, never more. */
async function ensureAllowance(key: Hex, market: Address, capMicros: bigint): Promise<void> {
  const account = privateKeyToAccount(key);
  const client = publicClient();
  const allowance = await client.readContract({ address: EXPECTED_COLLATERAL_EVM, abi: ERC20_ABI, functionName: 'allowance', args: [account.address, market] });
  if (allowance >= capMicros) return;
  const wallet = createWalletClient({ account, chain: hederaTestnet, transport: http(HASHIO_RPC_URL) });
  const hash = await wallet.writeContract({ address: EXPECTED_COLLATERAL_EVM, abi: ERC20_ABI, functionName: 'approve', args: [market, capMicros] });
  await client.waitForTransactionReceipt({ hash });
  log('approved USDC for one order', { market, capMicros: capMicros.toString(), hash });
}

async function fetchQuotes(origin: string, market: Address, taker: Address, units: number): Promise<unknown[]> {
  const quotes: unknown[] = [];
  for (const side of ['LONG', 'SHORT'] as const) {
    const res = await fetch(`${origin}/v1/quotes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ market, side, units, taker }),
    });
    if (res.ok) quotes.push(((await res.json()) as { quote: unknown }).quote);
    else log(`no ${side} quote`, { status: res.status });
  }
  return quotes;
}

/** A declared exposure this market serves, with the units still to hedge. */
interface HedgeExposure {
  id: string;
  side: 'LONG' | 'SHORT';
  remaining: number;
}

async function cycle(db: ReturnType<typeof openOperatorDb>, market: MarketRecord, origin: string, hedgerKey: Hex, maxOrderMicros: bigint, maxOrderUnits: number, exposure?: HedgeExposure): Promise<void> {
  const seriesId = market.seriesId;
  const latest = latestAnchoredSnapshot(db, seriesId);
  if (!latest) return log('skip: no anchored index yet', { seriesId });
  const taker = privateKeyToAccount(hedgerKey).address;
  const quotes = await fetchQuotes(origin, market.address as Address, taker, maxOrderUnits);
  if (quotes.length === 0) return log('skip: maker offers no quote', { seriesId });

  await ensureAllowance(hedgerKey, market.address as Address, maxOrderMicros);

  // The agent pays for its own data: buy the current snapshot over x402 first
  // (exactly once per round; a rerun reuses the persisted signature) and anchor
  // the decision to that purchased round. The spend is logged with the inference spend.
  const bought = await runUntil('buy-snapshot', [latest.evidenceHash], {}, (o) => o.includes('"status":200'));
  if (!bought.ok) return log('snapshot purchase did not complete; no hedge this cycle', { seriesId, round: latest.evidenceHash, out: bought.out });
  log('bought snapshot', { seriesId, purchase: bought.out });

  const jobId = randomUUID();
  const paid = await runUntil('pay-inference', [jobId], {}, (o) => o.includes('"status":200'));
  if (!paid.ok) return log('inference payment did not complete; no hedge this cycle', { seriesId, jobId, out: paid.out });

  const dir = path.join(path.dirname(resolveDbPath(process.env)), 'agent');
  mkdirSync(dir, { recursive: true });
  const quotesFile = path.join(dir, `${jobId}.quotes.json`);
  writeFileSync(quotesFile, JSON.stringify(quotes));

  const hedge = runCli('market', ['hedge', seriesId, jobId, quotesFile], {
    HEDGENT_MARKET_ADDRESS: market.address,
    HEDGE_SNAPSHOT_EVIDENCE_HASH: latest.evidenceHash,
    ...(exposure ? { HEDGE_EXPOSURE_ID: exposure.id, HEDGE_EXPOSURE_SIDE: exposure.side, HEDGE_TARGET_UNITS: String(exposure.remaining) } : {}),
  });
  log(`hedge ${seriesId}`, hedge.out);
  if (hedge.ok && hedge.out.includes('"outcome":"pending_approval"')) {
    // Guardrail, not a failure: a human runs `market approve|deny <jobId>`, then re-runs `market hedge`.
    return log(`order awaits human approval ${seriesId}; not filled`, { jobId });
  }
  if (hedge.ok && hedge.out.includes('"outcome":"submitted"')) {
    const settled = await runUntil('market', ['reconcile', jobId], {}, (o) => o.includes('"outcome":"filled"'));
    log(`reconcile ${seriesId}`, settled.out);
  }
}

async function main(): Promise<void> {
  const env = process.env;
  const origin = resolvePublicOrigin(requiredEnv(env, 'HEDGENT_PUBLIC_ORIGIN'));
  const hedgerKey = parsePrivateKey(env, 'HEDGER_PRIVATE_KEY');
  const maxOrderMicros = positiveIntEnv(env, 'HEDGE_MAX_ORDER_MICROS');
  const maxOrderUnits = Number(positiveIntEnv(env, 'HEDGE_MAX_ORDER_UNITS'));
  const once = process.argv.includes('--once');
  const arg = (name: string, fallback: number) => {
    const i = process.argv.indexOf(name);
    return i === -1 ? fallback : Number(process.argv[i + 1]);
  };
  const intervalMs = arg('--interval', 120) * 1000;
  const cooldown = arg('--cooldown', 600);
  const db = openOperatorDb(env);
  const lastAttempt = new Map<string, number>();

  log('agent started', { hedger: privateKeyToAccount(hedgerKey).address, cooldown, maxOrderMicros: maxOrderMicros.toString() });
  for (;;) {
    const now = nowSeconds();
    // Optional exposure profile, re-read every pass. An invalid file hedges nothing (fail closed).
    let exposures: Exposure[] | null = null;
    try {
      exposures = loadExposures(env);
    } catch (err) {
      log('exposure profile invalid; skipping this pass', err instanceof Error ? err.message : String(err));
      if (once) return;
      await sleep(intervalMs);
      continue;
    }
    const kindMarkets = exposures ? listKindMarkets(db, now) : [];
    for (const market of listMarkets(db)) {
      // HEDGE_SERIES limits the loop to one series (each market costs a paid snapshot and inference call).
      if (env.HEDGE_SERIES && market.seriesId !== env.HEDGE_SERIES) continue;
      if (now >= market.expiry - STOP_BEFORE_EXPIRY_SECONDS) continue;
      if (now - (lastAttempt.get(market.address) ?? 0) < cooldown) continue;
      let exposure: HedgeExposure | undefined;
      const kind = kindMarkets.find((m) => m.record.address === market.address)?.kind;
      const declared = exposures?.find((e) => exposureKey(e) === kind);
      if (declared) {
        const target = targetUnits(declared, bandWidthIndexPoints(BigInt(market.lowerE6), BigInt(market.upperE6)));
        const remaining = remainingUnits(target, hedgedUnitsOpen(db, exposureKey(declared), kindMarkets));
        if (remaining <= 0) {
          log('skip: exposure target already hedged', { seriesId: market.seriesId, exposure: declared.id, target });
          continue;
        }
        exposure = { id: declared.id, side: exposureSide(declared), remaining };
      }
      lastAttempt.set(market.address, now);
      try {
        await cycle(db, market, origin, hedgerKey, maxOrderMicros, maxOrderUnits, exposure);
      } catch (err) {
        log(`error ${market.seriesId}`, err instanceof Error ? err.message : String(err));
      }
    }
    if (once) return;
    await sleep(intervalMs);
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : 'unexpected error'));
