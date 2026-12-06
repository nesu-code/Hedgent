/**
 * "Try the agent": runs the real hedger CLI once per visitor, with the visitor
 * acting as the human approver. The server only supervises child processes:
 * every guard (budget lock, HCS anchoring, exactly-once fill) stays in the CLIs.
 *
 * The pure parts (log parsing, limits, state transitions) take their clock,
 * process spawner and DB reader as dependencies so they are unit-testable.
 */
import { spawn as nodeSpawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { resolveDbPath, resolveExposuresPath } from '../config.js';
import { SLUG_RE, isRecord } from '../lib/guards.js';
import { topicLink, txLink } from '../chain/explorer.js';
import { readExposureRun, readRun, type HedgeRun } from './store.js';

export type TryState = 'running' | 'hold' | 'awaiting_approval' | 'approved_filling' | 'filled' | 'denied' | 'failed' | 'expired';
export type StepKey = 'data' | 'decision' | 'anchor' | 'guardrail' | 'order';
export type StepStatus = 'pending' | 'active' | 'done' | 'failed';
export interface Step {
  key: StepKey;
  label: string;
  status: StepStatus;
  url?: string;
}

export interface TryRun {
  runId: string;
  scenario: string;
  seriesId: string;
  state: TryState;
  steps: Step[];
  decision: { side: 'LONG' | 'SHORT' | 'HOLD'; reason: string; hcsSequence: string | null; hcsTopicUrl: string | null } | null;
  order: { side: string; units: string; totalMicros: string; expiresAt: string | null } | null;
  fill: { txHash: string; hashscanUrl: string | null } | null;
  error: string | null;
  startedAt: string;
  /** Internal, never serialized. */
  jobId: string | null;
  expiresAtMs: number | null;
  child: ChildLike | null;
}

export type PublicRun = Omit<TryRun, 'jobId' | 'expiresAtMs' | 'child'>;

export const publicRun = (r: TryRun): PublicRun => ({
  runId: r.runId,
  scenario: r.scenario,
  seriesId: r.seriesId,
  state: r.state,
  steps: r.steps,
  decision: r.decision,
  order: r.order,
  fill: r.fill,
  error: r.error,
  startedAt: r.startedAt,
});

// ---- configuration ----

export interface TryConfig {
  enabled: boolean;
  dailyMax: number;
  /** Runs allowed at the same time (running, filling or waiting for approval). */
  maxConcurrent: number;
  scenarios: { key: 'gpu' | 'idr'; label: string; seriesId: string }[];
  maxOrderMicros: string;
  /** Orders above this wait for a human; the default sits above the order cap, so the demo agent acts on its own. */
  approvalAboveMicros: string;
  budgetMicros: string;
  exposuresFile: string;
  runTimeoutMs: number;
  clientIntervalMs: number;
  dataPriceLabel: string;
}

const posInt = (raw: string | undefined, fallback: number): number => (raw && /^[1-9]\d{0,9}$/.test(raw.trim()) ? Number(raw) : fallback);
const posIntString = (raw: string | undefined, fallback: string): string => (raw && /^[1-9]\d{0,14}$/.test(raw.trim()) ? raw.trim() : fallback);
const slug = (raw: string | undefined, fallback: string): string => (raw && SLUG_RE.test(raw.trim()) ? raw.trim() : fallback);

export function resolveTryConfig(env: NodeJS.ProcessEnv): TryConfig {
  const price = env.SNAPSHOT_PRICE_MICROS && /^[1-9]\d{0,9}$/.test(env.SNAPSHOT_PRICE_MICROS) ? Number(env.SNAPSHOT_PRICE_MICROS) / 1_000_000 : 0.01;
  return {
    enabled: env.HEDGENT_TRY_ENABLED === '1',
    dailyMax: posInt(env.HEDGENT_TRY_DAILY_MAX, 12),
    maxConcurrent: posInt(env.HEDGENT_TRY_MAX_CONCURRENT, 3),
    scenarios: [
      { key: 'gpu', label: 'GPU compute costs', seriesId: slug(env.HEDGENT_TRY_GPU_SERIES, 'h100-7d') },
      { key: 'idr', label: 'USD/IDR exchange rate', seriesId: slug(env.HEDGENT_TRY_IDR_SERIES, 'usd-idr-7d') },
    ],
    approvalAboveMicros: posIntString(env.HEDGENT_TRY_APPROVAL_ABOVE_MICROS, '2000000'),
    maxOrderMicros: posIntString(env.HEDGENT_TRY_MAX_ORDER_MICROS, '1500000'),
    budgetMicros: posIntString(env.HEDGENT_TRY_BUDGET_MICROS, '5000000'),
    exposuresFile: resolveExposuresPath({ HEDGENT_EXPOSURES_FILE: env.HEDGENT_TRY_EXPOSURES_FILE } as NodeJS.ProcessEnv),
    runTimeoutMs: 180_000,
    clientIntervalMs: 5 * 60_000,
    dataPriceLabel: `$${price}`,
  };
}

// ---- child environment: an allowlist, never the whole process.env ----

const PASSTHROUGH = [
  'PATH', 'HOME', 'TMPDIR', 'LANG', 'NODE_ENV', 'NODE_OPTIONS', 'NODE_EXTRA_CA_CERTS', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY',
  // what agent.ts, buy-snapshot, pay-inference and market read today
  'HEDGENT_PUBLIC_ORIGIN', 'HEDGENT_DB_PATH', 'HEDGENT_SIGNATURE_DIR', 'HEDGENT_DEBUG',
  'HEDGER_PRIVATE_KEY', 'INFERENCE_PAYER_ID', 'INFERENCE_PAYEE_ID', 'INFERENCE_PRICE_MICROS', 'INFERENCE_ROUTE_TOKEN', 'INFERENCE_MODEL',
  'SNAPSHOT_BUYER_ID', 'SNAPSHOT_PAYEE_ID', 'SNAPSHOT_PRICE_MICROS',
  'HEDGE_RISK_BPS', 'HEDGE_MAX_ORDER_UNITS', 'DECISION_MODEL', 'LLM_PROVIDER', 'LLM_MAX_OUTPUT_TOKENS',
  'OPENAI_API_KEY', 'HEURIST_API_TOKEN', 'TOKENROUTER_API_KEY',
  'HCS_ACCOUNT_ID', 'HCS_PRIVATE_KEY', 'HCS_TOPIC_ID', 'HCS_SUBMIT_KEY',
];

export function buildChildEnv(env: NodeJS.ProcessEnv, cfg: TryConfig, seriesId: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of PASSTHROUGH) if (env[k] !== undefined) out[k] = env[k]!;
  return {
    ...out,
    HEDGE_SERIES: seriesId,
    HEDGE_APPROVAL_ABOVE_MICROS: cfg.approvalAboveMicros,
    HEDGE_MAX_ORDER_MICROS: cfg.maxOrderMicros,
    HEDGE_BUDGET_MICROS: cfg.budgetMicros,
    HEDGENT_EXPOSURES_FILE: cfg.exposuresFile,
  };
}

// ---- log parsing ----

export type LogEvent =
  | { kind: 'bought' }
  | { kind: 'snapshot_failed' }
  | { kind: 'inference_failed'; jobId: string | null }
  | { kind: 'skip'; reason: string }
  | { kind: 'hedge'; ok: boolean; result: Record<string, unknown> | null }
  | { kind: 'reconcile'; result: Record<string, unknown> | null }
  | { kind: 'error' };

function parseDetail(rest: string): unknown {
  const text = rest.trim();
  if (!text) return null;
  try {
    const first: unknown = JSON.parse(text);
    if (typeof first === 'string') {
      try {
        return JSON.parse(first);
      } catch {
        return first;
      }
    }
    return first;
  } catch {
    return text;
  }
}

/** One agent log line: `[iso] message {detail json}`. Unknown lines yield null. */
export function parseLogLine(line: string): LogEvent | null {
  const m = /^\[[^\]]*\]\s+(.*)$/.exec(line.trim());
  if (!m) return null;
  const body = m[1]!;
  if (body.startsWith('bought snapshot')) return { kind: 'bought' };
  if (body.startsWith('snapshot purchase did not complete')) return { kind: 'snapshot_failed' };
  if (body.startsWith('inference payment did not complete')) {
    const d = parseDetail(body.slice('inference payment did not complete'.length));
    return { kind: 'inference_failed', jobId: isRecord(d) && typeof d.jobId === 'string' ? d.jobId : null };
  }
  if (body.startsWith('skip:')) return { kind: 'skip', reason: body.slice(5).split(' {')[0]!.trim() };
  const h = /^hedge\s+\S+\s+(.*)$/.exec(body);
  if (h) {
    const d = parseDetail(h[1]!);
    return isRecord(d) && typeof d.outcome === 'string' ? { kind: 'hedge', ok: true, result: d } : { kind: 'hedge', ok: false, result: null };
  }
  const r = /^reconcile\s+\S+\s+(.*)$/.exec(body);
  if (r) {
    const d = parseDetail(r[1]!);
    return { kind: 'reconcile', result: isRecord(d) ? d : null };
  }
  if (/^error\s/.test(body)) return { kind: 'error' };
  return null;
}

// ---- state transitions ----

const SKIP_MESSAGES: [RegExp, string][] = [
  [/no anchored index/, 'No fresh price index is available for this market right now.'],
  [/no quote/, 'The market maker is not offering a quote right now.'],
  [/exposure target already hedged/, 'This exposure is already fully hedged.'],
];

export interface Lookups {
  readRun(jobId: string): HedgeRun | null;
  /** Unix seconds the stored quote stays valid, or null if unknown. */
  quoteValidUntil(jobId: string, nonce: string | null): number | null;
}

const setStep = (run: TryRun, key: StepKey, status: StepStatus, label?: string, url?: string) => {
  const s = run.steps.find((x) => x.key === key)!;
  s.status = status;
  if (label) s.label = label;
  if (url) s.url = url;
};

export function newSteps(dataPrice: string): Step[] {
  return [
    { key: 'data', label: `Paying ${dataPrice} for price data over x402`, status: 'active' },
    { key: 'decision', label: 'The model is deciding', status: 'pending' },
    { key: 'anchor', label: 'Writing the decision to Hedera', status: 'pending' },
    { key: 'guardrail', label: 'Checking the safety rules', status: 'pending' },
    { key: 'order', label: 'Preparing the order', status: 'pending' },
  ];
}

const failStep = (run: TryRun, message: string) => {
  const active = run.steps.find((s) => s.status === 'active') ?? run.steps.find((s) => s.status === 'pending')!;
  active.status = 'failed';
  run.state = 'failed';
  run.error = message;
};

function readDecision(run: TryRun, row: HedgeRun | null): void {
  if (!row || row.side === null) return;
  let seq: string | null = null;
  let topic: string | null = null;
  try {
    const a: unknown = row.decisionAnchorJson ? JSON.parse(row.decisionAnchorJson) : null;
    if (isRecord(a) && typeof a.sequence === 'string') seq = a.sequence;
    if (isRecord(a) && typeof a.topicId === 'string') topic = a.topicId;
  } catch {
    // the anchor stays unknown
  }
  const side = row.side === 'LONG' || row.side === 'SHORT' ? row.side : 'HOLD';
  run.decision = { side, reason: row.reason ?? '', hcsSequence: seq, hcsTopicUrl: topicLink(topic) };
  setStep(run, 'decision', 'done', side === 'HOLD' ? 'The model decided to hold and explained why' : `The model chose ${side === 'LONG' ? 'Up' : 'Down'} and explained why`);
  if (seq) setStep(run, 'anchor', 'done', `Decision written to Hedera (message #${seq})`, topicLink(topic) ?? undefined);
  else setStep(run, 'anchor', 'done', 'Decision written to Hedera');
}

/** Apply one parsed log event to a running run. Pure apart from the lookups. */
export function applyEvent(run: TryRun, ev: LogEvent, dataPrice: string, lk: Lookups): void {
  if (run.state !== 'running' && run.state !== 'approved_filling') return;
  switch (ev.kind) {
    case 'bought':
      setStep(run, 'data', 'done', `Paid ${dataPrice} for price data over x402`);
      setStep(run, 'decision', 'active');
      return;
    case 'snapshot_failed':
      return failStep(run, 'The price data purchase did not complete, so the agent stopped before spending more.');
    case 'inference_failed':
      return failStep(run, 'The model payment did not complete, so the agent stopped before deciding.');
    case 'skip': {
      const msg = SKIP_MESSAGES.find(([re]) => re.test(ev.reason))?.[1] ?? 'The agent skipped this market.';
      return failStep(run, msg);
    }
    case 'error':
      return failStep(run, 'The agent hit an error and stopped.');
    case 'reconcile': {
      if (run.state !== 'approved_filling' && run.state !== 'running') return;
      if (ev.result?.outcome === 'filled' && typeof ev.result.txHash === 'string') {
        run.fill = { txHash: ev.result.txHash, hashscanUrl: txLink(ev.result.txHash) };
        run.state = 'filled';
        setStep(run, 'order', 'done', 'Order filled', run.fill.hashscanUrl ?? undefined);
      }
      return;
    }
    case 'hedge': {
      if (!ev.result) return failStep(run, 'The safety rules or a check refused this run. Nothing was spent on an order.');
      const jobId = typeof ev.result.jobId === 'string' ? ev.result.jobId : null;
      run.jobId = jobId;
      const row = jobId ? lk.readRun(jobId) : null;
      readDecision(run, row);
      const outcome = ev.result.outcome;
      if (outcome === 'hold') {
        setStep(run, 'guardrail', 'done', 'Safety rules checked');
        setStep(run, 'order', 'done', 'No order needed');
        run.state = 'hold';
      } else if (outcome === 'pending_approval') {
        setStep(run, 'decision', 'done');
        setStep(run, 'anchor', 'done');
        setStep(run, 'guardrail', 'done', 'Safety rules checked');
        setStep(run, 'order', 'active', 'Order waiting for you');
        const nonce = row?.quoteNonce ?? null;
        const until = jobId ? lk.quoteValidUntil(jobId, nonce) : null;
        run.expiresAtMs = until === null ? null : until * 1000;
        run.order = {
          side: String(ev.result.side ?? row?.side ?? ''),
          units: String(ev.result.units ?? row?.units ?? ''),
          totalMicros: String(ev.result.totalMicros ?? row?.totalMicros ?? ''),
          expiresAt: until === null ? null : new Date(until * 1000).toISOString(),
        };
        run.state = 'awaiting_approval';
      } else if (outcome === 'submitted') {
        setStep(run, 'guardrail', 'done', 'Safety rules checked');
        setStep(run, 'order', 'active', 'Filling the order');
        run.state = 'approved_filling';
      } else {
        failStep(run, 'The safety rules stopped this run. Nothing was spent on an order.');
      }
      return;
    }
  }
}

/** The child exited. Decide the final state if no event already did. */
export function finishRun(run: TryRun, exitCode: number | null, timedOut: boolean): void {
  if (run.state !== 'running') return;
  if (timedOut) return failStep(run, 'The run took too long and was stopped.');
  failStep(run, exitCode === 0 ? 'The agent finished without producing a decision.' : 'The agent stopped before finishing.');
}

// ---- limits ----

/** One run per client per interval, a daily cap per UTC day, one run at a time. Time comes from the caller. */
export class RunLimiter {
  private perClient = new Map<string, number>();
  private day = '';
  private count = 0;
  constructor(private readonly intervalMs: number, private readonly dailyMax: number) {}

  private roll(nowMs: number) {
    const day = new Date(nowMs).toISOString().slice(0, 10);
    if (day !== this.day) {
      this.day = day;
      this.count = 0;
    }
    for (const [k, t] of this.perClient) if (nowMs - t >= this.intervalMs) this.perClient.delete(k);
  }

  runsToday(nowMs: number): number {
    this.roll(nowMs);
    return this.count;
  }

  check(client: string, nowMs: number): { ok: true } | { ok: false; error: 'rate_limited'; retryAfterSeconds: number } | { ok: false; error: 'daily_limit' } {
    this.roll(nowMs);
    const last = this.perClient.get(client);
    if (last !== undefined) return { ok: false, error: 'rate_limited', retryAfterSeconds: Math.max(1, Math.ceil((last + this.intervalMs - nowMs) / 1000)) };
    if (this.count >= this.dailyMax) return { ok: false, error: 'daily_limit' };
    return { ok: true };
  }

  record(client: string, nowMs: number): void {
    this.roll(nowMs);
    this.perClient.set(client, nowMs);
    this.count += 1;
  }
}

// ---- service ----

export interface ChildLike {
  pid?: number;
  stdout: { on(ev: 'data', cb: (chunk: Buffer | string) => void): unknown } | null;
  stderr: { on(ev: 'data', cb: (chunk: Buffer | string) => void): unknown } | null;
  on(ev: 'close', cb: (code: number | null) => void): unknown;
  on(ev: 'error', cb: (err: Error) => void): unknown;
}
export type SpawnFn = (cmd: string, args: string[], opts: { env: Record<string, string>; cwd: string }) => ChildLike;

export interface TryDeps {
  db: DatabaseSync;
  env: NodeJS.ProcessEnv;
  spawn?: SpawnFn;
  killPid?: (pid: number) => void;
  now?: () => number;
  newId?: () => string;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
  config?: TryConfig;
  serverRoot?: string;
  quoteValidUntil?: Lookups['quoteValidUntil'];
  reconcileTries?: number;
}

const HISTORY = 20;
const QUOTES_FALLBACK_MS = 15 * 60_000;

function findServerRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    if (existsSync(path.join(dir, 'node_modules/.bin/tsx'))) return dir;
    dir = path.dirname(dir);
  }
  throw new Error('server root not found');
}

const defaultSpawn: SpawnFn = (cmd, args, opts) => nodeSpawn(cmd, args, { ...opts, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
const defaultKill = (pid: number) => {
  try {
    process.kill(-pid, 'SIGKILL'); // the child's own process group, by PID
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
};

export type StartResult =
  | { ok: true; run: TryRun }
  | { ok: false; status: 400 | 409 | 429 | 503; body: Record<string, unknown> };
export type ActResult = { ok: true; run: TryRun } | { ok: false; status: 404 | 409; body: Record<string, unknown> };

export class TryAgent {
  readonly cfg: TryConfig;
  private readonly runs = new Map<string, TryRun>();
  private readonly limiter: RunLimiter;
  private readonly d: Required<Omit<TryDeps, 'config' | 'quoteValidUntil' | 'serverRoot' | 'reconcileTries'>> & { serverRoot: string; reconcileTries: number };
  private readonly envs = new Map<string, Record<string, string>>();
  private readonly quoteLookup: Lookups['quoteValidUntil'];

  constructor(deps: TryDeps) {
    this.cfg = deps.config ?? resolveTryConfig(deps.env);
    this.limiter = new RunLimiter(this.cfg.clientIntervalMs, this.cfg.dailyMax);
    this.d = {
      db: deps.db,
      env: deps.env,
      spawn: deps.spawn ?? defaultSpawn,
      killPid: deps.killPid ?? defaultKill,
      now: deps.now ?? Date.now,
      newId: deps.newId ?? randomUUID,
      sleep: deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      log: deps.log ?? ((l) => console.log(l)),
      serverRoot: deps.serverRoot ?? '',
      reconcileTries: deps.reconcileTries ?? 12,
    };
    this.quoteLookup = deps.quoteValidUntil ?? ((jobId, nonce) => this.readQuoteValidUntil(jobId, nonce));
  }

  private get lookups(): Lookups {
    return { readRun: (j) => readRun(this.d.db, j), quoteValidUntil: this.quoteLookup };
  }

  private quotesFile(jobId: string): string {
    return path.join(path.dirname(resolveDbPath(this.d.env)), 'agent', `${jobId}.quotes.json`);
  }

  private readQuoteValidUntil(jobId: string, nonce: string | null): number | null {
    try {
      const quotes: unknown = JSON.parse(readFileSync(this.quotesFile(jobId), 'utf8'));
      if (!Array.isArray(quotes)) return null;
      const q = quotes.find((x) => isRecord(x) && nonce !== null && String(x.nonce) === nonce);
      return isRecord(q) && typeof q.validUntil === 'number' ? q.validUntil : null;
    } catch {
      return null;
    }
  }

  private root(): string {
    if (!this.d.serverRoot) this.d.serverRoot = findServerRoot();
    return this.d.serverRoot;
  }
  private cmd(): string {
    return path.join(this.root(), 'node_modules/.bin/tsx');
  }
  private script(name: string): string {
    return path.join(this.root(), 'src/cli', `${name}.ts`);
  }

  private busy(): boolean {
    let active = 0;
    for (const r of this.runs.values()) {
      this.refresh(r);
      if (r.state === 'running' || r.state === 'approved_filling' || r.state === 'awaiting_approval') active++;
    }
    return active >= this.cfg.maxConcurrent;
  }

  /** Lazy expiry of a parked order. */
  private refresh(r: TryRun): void {
    if (r.state !== 'awaiting_approval') return;
    const limit = r.expiresAtMs ?? Date.parse(r.startedAt) + QUOTES_FALLBACK_MS;
    if (this.d.now() >= limit) {
      r.state = 'expired';
      setStep(r, 'order', 'failed', 'Order expired before you approved it');
      r.error = 'The signed quote expired. Nothing was spent on an order. Start a new run.';
      this.d.log(`try-run ${r.runId} scenario=${r.scenario} series=${r.seriesId} state=expired`);
    }
  }

  info() {
    const nowMs = this.d.now();
    return {
      enabled: this.cfg.enabled,
      busy: this.cfg.enabled ? this.busy() : false,
      runsToday: this.limiter.runsToday(nowMs),
      dailyMax: this.cfg.dailyMax,
      scenarios: this.cfg.scenarios.map(({ key, label, seriesId }) => ({ key, label, seriesId })),
    };
  }

  get(runId: string): TryRun | null {
    const r = this.runs.get(runId) ?? null;
    if (r) this.refresh(r);
    return r;
  }

  start(scenario: unknown, client: string): StartResult {
    if (!this.cfg.enabled) return { ok: false, status: 503, body: { error: 'try_disabled' } };
    const sc = this.cfg.scenarios.find((s) => s.key === scenario);
    if (!sc) return { ok: false, status: 400, body: { error: 'unknown_scenario' } };
    if (this.busy()) return { ok: false, status: 409, body: { error: 'busy' } };
    const nowMs = this.d.now();
    const gate = this.limiter.check(client, nowMs);
    if (!gate.ok) return { ok: false, status: 429, body: gate.error === 'rate_limited' ? { error: gate.error, retryAfterSeconds: gate.retryAfterSeconds } : { error: gate.error } };
    this.limiter.record(client, nowMs);

    const run: TryRun = {
      runId: this.d.newId(),
      scenario: sc.key,
      seriesId: sc.seriesId,
      state: 'running',
      steps: newSteps(this.cfg.dataPriceLabel),
      decision: null,
      order: null,
      fill: null,
      error: null,
      startedAt: new Date(nowMs).toISOString(),
      jobId: null,
      expiresAtMs: null,
      child: null,
    };
    this.runs.set(run.runId, run);
    while (this.runs.size > HISTORY) {
      const oldest = this.runs.keys().next().value as string;
      this.runs.delete(oldest);
      this.envs.delete(oldest);
    }
    const env = buildChildEnv(this.d.env, this.cfg, sc.seriesId);
    this.envs.set(run.runId, env);
    this.launch(run, env);
    return { ok: true, run };
  }

  private launch(run: TryRun, env: Record<string, string>): void {
    let timedOut = false;
    let buf = '';
    const feed = (chunk: Buffer | string) => {
      buf += chunk.toString();
      let i: number;
      while ((i = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        const ev = parseLogLine(line);
        if (ev) applyEvent(run, ev, this.cfg.dataPriceLabel, this.lookups);
      }
    };
    let child: ChildLike;
    try {
      child = this.d.spawn(this.cmd(), [this.script('agent'), '--once', '--cooldown', '0'], { env, cwd: this.root() });
    } catch {
      failStep(run, 'The agent could not be started.');
      return this.logEnd(run);
    }
    run.child = child;
    child.stdout?.on('data', feed);
    child.stderr?.on('data', () => undefined);
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) this.d.killPid(child.pid);
    }, this.cfg.runTimeoutMs);
    timer.unref?.();
    let done = false;
    const end = (code: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (buf.trim()) feed('\n');
      run.child = null;
      finishRun(run, code, timedOut);
      this.logEnd(run);
    };
    child.on('close', end);
    child.on('error', () => end(null));
  }

  private logEnd(run: TryRun): void {
    this.d.log(`try-run ${run.runId} scenario=${run.scenario} series=${run.seriesId} state=${run.state}`);
  }

  /** Spawn one CLI to completion; resolves with its last stdout line (never rejects). */
  private runOnce(args: string[], env: Record<string, string>, timeoutMs = 120_000): Promise<{ ok: boolean; out: string }> {
    return new Promise((resolve) => {
      let out = '';
      let settled = false;
      let child: ChildLike;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok, out: out.trim().split('\n').pop() ?? '' });
      };
      try {
        child = this.d.spawn(this.cmd(), args, { env, cwd: this.root() });
      } catch {
        return resolve({ ok: false, out: '' });
      }
      const timer = setTimeout(() => {
        if (child.pid) this.d.killPid(child.pid);
        finish(false);
      }, timeoutMs);
      timer.unref?.();
      child.stdout?.on('data', (c) => (out += c.toString()));
      child.stderr?.on('data', () => undefined);
      child.on('close', (code) => finish(code === 0));
      child.on('error', () => finish(false));
    });
  }

  private rejectNotParked(run: TryRun): ActResult {
    return { ok: false, status: 409, body: { error: run.state === 'expired' ? 'quote_expired' : 'not_awaiting_approval' } };
  }

  approve(runId: string): ActResult {
    const run = this.get(runId);
    if (!run) return { ok: false, status: 404, body: { error: 'run_not_found' } };
    if (run.state !== 'awaiting_approval' || !run.jobId) return this.rejectNotParked(run);
    run.state = 'approved_filling';
    setStep(run, 'order', 'active', 'Order approved, filling it on Hedera');
    void this.fill(run, run.jobId);
    return { ok: true, run };
  }

  deny(runId: string): ActResult {
    const run = this.get(runId);
    if (!run) return { ok: false, status: 404, body: { error: 'run_not_found' } };
    if (run.state !== 'awaiting_approval' || !run.jobId) return this.rejectNotParked(run);
    const jobId = run.jobId;
    run.state = 'denied';
    setStep(run, 'order', 'failed', 'You declined the order');
    const env = this.envs.get(run.runId) ?? buildChildEnv(this.d.env, this.cfg, run.seriesId);
    void this.runOnce([this.script('market'), 'deny', jobId], env).then((r) => {
      if (!r.ok) run.error = 'The denial could not be recorded; the quote will expire on its own.';
      this.logEnd(run);
    });
    return { ok: true, run };
  }

  private async fill(run: TryRun, jobId: string): Promise<void> {
    const fail = (msg: string) => {
      run.state = 'failed';
      run.error = msg;
      setStep(run, 'order', 'failed');
      this.logEnd(run);
    };
    const row = readRun(this.d.db, jobId);
    if (!row) return fail('The parked order could not be found.');
    const env: Record<string, string> = {
      ...(this.envs.get(run.runId) ?? buildChildEnv(this.d.env, this.cfg, run.seriesId)),
      HEDGENT_MARKET_ADDRESS: row.marketAddress,
      HEDGE_SNAPSHOT_EVIDENCE_HASH: row.evidenceHash,
    };
    const exposure = readExposureRun(this.d.db, jobId);
    if (exposure) {
      env.HEDGE_EXPOSURE_ID = exposure.exposureId;
      env.HEDGE_EXPOSURE_SIDE = exposure.side;
      env.HEDGE_TARGET_UNITS = String(exposure.targetUnits);
    }
    const expired = () => run.expiresAtMs !== null && this.d.now() >= run.expiresAtMs;
    const tooLate = () => fail('The signed quote expired before the order could be filled. Nothing was lost. Start a new run.');

    const approved = await this.runOnce([this.script('market'), 'approve', jobId], env);
    if (!approved.ok) return fail('The approval could not be recorded.');
    if (expired()) return tooLate();
    const quotesFile = this.quotesFile(jobId);
    const hedge = await this.runOnce([this.script('market'), 'hedge', run.seriesId, jobId, quotesFile], env);
    let outcome: Record<string, unknown> | null = null;
    try {
      const p: unknown = JSON.parse(hedge.out);
      outcome = isRecord(p) ? p : null;
    } catch {
      outcome = null;
    }
    if (!hedge.ok || outcome?.outcome !== 'submitted') return expired() ? tooLate() : fail('The order was not placed. The safety rules or the market refused it.');
    for (let i = 0; i < this.d.reconcileTries; i++) {
      const rec = await this.runOnce([this.script('market'), 'reconcile', jobId], env);
      let res: Record<string, unknown> | null = null;
      try {
        const p: unknown = JSON.parse(rec.out);
        res = isRecord(p) ? p : null;
      } catch {
        res = null;
      }
      if (rec.ok && res?.outcome === 'filled' && typeof res.txHash === 'string') {
        run.fill = { txHash: res.txHash, hashscanUrl: txLink(res.txHash) };
        run.state = 'filled';
        setStep(run, 'order', 'done', 'Order filled', run.fill.hashscanUrl ?? undefined);
        return this.logEnd(run);
      }
      await this.d.sleep(5000);
    }
    return fail('The order was sent but Hedera has not confirmed it yet. Check HashScan.');
  }
}

/** First IP of cf-connecting-ip, else x-forwarded-for; a shared bucket if neither is present. */
export function clientKey(get: (name: string) => string | undefined): string {
  const cf = get('cf-connecting-ip')?.trim();
  if (cf) return cf.slice(0, 64);
  const xff = get('x-forwarded-for')?.split(',')[0]?.trim();
  return xff ? xff.slice(0, 64) : 'unknown';
}
