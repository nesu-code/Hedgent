/**
 * Fast end-to-end market simulation on Hedera testnet.
 *
 *   pnpm --filter @hedgent/server sim:e2e [--open 360] [--move 10] [--keep-server]
 *
 * Deploys a short-lived HedgentMarket, then runs every real path a user and
 * the agents touch: maker inventory, a participant wallet that mints a pair
 * and buys LONG from a signed maker quote, the AI hedger (x402 inference →
 * model decision → HCS anchor → fill), publisher settlement, and redemption
 * for every holder. Nothing is mocked: the operator CLIs and the contract are
 * the production code paths.
 *
 * Honesty: index rates are SYNTHETIC and labeled as such in the manifest. A
 * simulation proves the mechanism, never real cost movement.
 *
 * Isolation: each run gets its own SQLite DB and server port under
 * data/sim/<runId>/. The participant key is generated per run, written only
 * there (mode 0600), and plays the role of a browser wallet — it is never
 * read by the server.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, http, parseAbi, parseEther, type Address, type Hex } from 'viem';
import { hederaTestnet } from 'viem/chains';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
  ERC20_ABI,
  EXPECTED_COLLATERAL_EVM,
  HASHIO_RPC_URL,
  HEDGENT_MARKET_ABI,
} from '../chain/market.js';
import { createSnapshot, parseManifest, type BenchmarkManifest } from '../benchmark/index.js';
import { contractLink } from '../chain/explorer.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(here, '../..');
const REPO_ROOT = path.resolve(SERVER_DIR, '../..');
const USDC = EXPECTED_COLLATERAL_EVM as Address;

const SIM_ABI = parseAbi([
  'function mintPair(uint256 units)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function provisionClaims() payable',
]);

// Synthetic rates. Opening index = 100.000000 (rates equal the baseline).
const BASE = { input: 150_000n, output: 500_000n, gpu: 1_000_000n };
// Band chosen so LONG opens cheap (fair 0.125) and a modest paid bill can size one unit.
const LOWER_E6 = 95_000_000n;
const UPPER_E6 = 135_000_000n;
const INFERENCE_PRICE_MICROS = 150_000n;
const LONG_QUOTE_MICROS = 125_000n;
const SHORT_QUOTE_MICROS = 875_000n;
const MAKER_PAIRS = 2n;
const USER_USDC = 1_500_000n;
const USER_HBAR = '10';
const PROVISION_HBAR = '100';

// ---------- args / env ----------

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const v = Number(process.argv[i + 1]);
  if (!Number.isFinite(v)) throw new Error(`--${name} must be a number`);
  return v;
}

const OPEN_SECONDS = arg('open', 360);
const MOVE_PCT = arg('move', 10);
const KEEP_SERVER = process.argv.includes('--keep-server');

function need(key: string): string {
  const v = process.env[key];
  if (!v || v.trim().length === 0) throw new Error(`missing env ${key} (export the repo .env first)`);
  return v.trim();
}

const PUBLISHER_KEY = need('PUBLISHER_PRIVATE_KEY') as Hex;
const MAKER_KEY = need('MAKER_PRIVATE_KEY') as Hex;
const HEDGER_KEY = need('HEDGER_PRIVATE_KEY') as Hex;

// ---------- logging ----------

const runId = `sim-${Math.floor(Date.now() / 1000)}`;
const runDir = path.join(REPO_ROOT, 'data', 'sim', runId);
mkdirSync(runDir, { recursive: true });
const t0 = Date.now();
const timeline: { t: number; step: string; detail: unknown }[] = [];

function log(step: string, detail: unknown = '') {
  const t = Math.round((Date.now() - t0) / 1000);
  timeline.push({ t, step, detail });
  const text = typeof detail === 'string' ? detail : JSON.stringify(detail, (_, v) => (typeof v === 'bigint' ? v.toString() : v));
  console.log(`[${String(t).padStart(4)}s] ${step.padEnd(28)} ${text}`);
}

function usdc(micros: bigint): string {
  const neg = micros < 0n;
  const m = neg ? -micros : micros;
  return `${neg ? '-' : ''}${m / 1_000_000n}.${(m % 1_000_000n).toString().padStart(6, '0')}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- chain helpers ----------

// Retrying transport: Hashio drops requests now and then. Resending the same
// signed raw transaction is idempotent (same hash), so retries are safe here.
const transport = () => http(HASHIO_RPC_URL, { retryCount: 4, retryDelay: 1500, timeout: 30_000 });
const client = createPublicClient({ chain: hederaTestnet, transport: transport() });

function walletForKey(key: Hex) {
  const account = privateKeyToAccount(key);
  return { account, wallet: createWalletClient({ account, chain: hederaTestnet, transport: transport() }) };
}
const publisher = walletForKey(PUBLISHER_KEY);
const maker = walletForKey(MAKER_KEY);
const hedger = walletForKey(HEDGER_KEY);

async function send(who: ReturnType<typeof walletForKey>, label: string, req: {
  address: Address; abi: readonly unknown[]; functionName: string; args?: readonly unknown[]; value?: bigint;
}): Promise<Hex> {
  const hash = await who.wallet.writeContract({ ...req, account: who.account, chain: who.wallet.chain } as never);
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (receipt.status !== 'success') throw new Error(`${label} reverted (${hash})`);
  log(label, hash);
  return hash;
}

const bal = (token: Address, who: Address) =>
  client.readContract({ address: token, abi: ERC20_ABI, functionName: 'balanceOf', args: [who] });

async function approve(who: ReturnType<typeof walletForKey>, token: Address, spender: Address, amount: bigint, label: string) {
  await send(who, label, { address: token, abi: ERC20_ABI, functionName: 'approve', args: [spender, amount] });
}

async function chainNow(): Promise<number> {
  return Number((await client.getBlock()).timestamp);
}

async function waitUntilChain(ts: number, label: string) {
  for (;;) {
    const now = await chainNow();
    if (now >= ts) return;
    const left = ts - now;
    log(label, `${left}s left`);
    await sleep(Math.min(left, 30) * 1000 + 1500);
  }
}

// ---------- CLI runner (real operator code paths) ----------

const TSX = path.join(SERVER_DIR, 'node_modules', '.bin', 'tsx');

/** stdout carries the CLI's JSON result; stderr only feeds failure messages. */
function cli(script: string, args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(TSX, [`src/cli/${script}.ts`, ...args], { cwd: SERVER_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => resolve({ code: code ?? 1, out: out.trim(), err: err.trim() }));
  });
}

async function cliOk(script: string, args: string[], env: NodeJS.ProcessEnv, label: string): Promise<string> {
  const r = await cli(script, args, env);
  if (r.code !== 0) throw new Error(`${label} failed: ${r.err || r.out}`);
  log(label, r.out.split('\n').pop() ?? '');
  return r.out;
}

/** Retry a CLI that legitimately reports "not yet" (mirror indexing, pending receipts). */
async function cliUntil(script: string, args: string[], env: NodeJS.ProcessEnv, label: string, done: (out: string) => boolean, tries = 12) {
  for (let i = 0; i < tries; i++) {
    const r = await cli(script, args, env);
    if (r.code === 0 && done(r.out)) {
      log(label, r.out.split('\n').pop() ?? '');
      return r.out;
    }
    await sleep(5000);
  }
  throw new Error(`${label}: did not complete after ${tries} attempts`);
}

// ---------- index observations ----------

function scaled(v: bigint, pct: number) {
  return (v * BigInt(Math.round((100 + pct) * 100))) / 10_000n;
}

function writeIndexInput(manifest: BenchmarkManifest, pct: number, file: string): { indexE6: string } {
  const now = Math.floor(Date.now() / 1000);
  const observation = {
    observedAt: now,
    sourceObservedAt: now - 1,
    inputRateMicros: scaled(BASE.input, pct).toString(),
    outputRateMicros: scaled(BASE.output, pct).toString(),
    gpuHourlyMicros: scaled(BASE.gpu, pct).toString(),
  };
  const snap = createSnapshot(manifest, observation, now);
  writeFileSync(file, JSON.stringify({ manifest, observation }, null, 1));
  return { indexE6: snap.indexE6 };
}

// ---------- main ----------

async function main() {
  log('run', { runId, openSeconds: OPEN_SECONDS, settleMovePct: MOVE_PCT, dir: path.relative(REPO_ROOT, runDir) });

  // 1. Deploy a short-lived market (publisher deploys and provisions, as in the runbook).
  const start = await chainNow();
  const expiry = start + OPEN_SECONDS;
  const deadline = expiry + 1200;
  const out = execFileSync('forge', [
    'create', '--broadcast', '--rpc-url', HASHIO_RPC_URL, '--chain', '296',
    '--private-key', PUBLISHER_KEY, 'src/HedgentMarket.sol:HedgentMarket',
    '--constructor-args', USDC, maker.account.address, publisher.account.address,
    String(expiry), String(deadline), LOWER_E6.toString(), UPPER_E6.toString(),
  ], { cwd: path.join(REPO_ROOT, 'contracts'), encoding: 'utf8' });
  const market = /Deployed to:\s*(0x[0-9a-fA-F]{40})/.exec(out)?.[1] as Address | undefined;
  if (!market) throw new Error(`deploy output not understood:\n${out}`);
  log('deploy market', { market, expiry, deadline });

  await send(publisher, 'provision claims (HTS)', {
    address: market, abi: SIM_ABI, functionName: 'provisionClaims', value: parseEther(PROVISION_HBAR),
  });
  const [longToken, shortToken] = await Promise.all([
    client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'longToken' }),
    client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'shortToken' }),
  ]);
  log('claims', { longToken, shortToken });

  // 2. Simulation series + isolated server.
  const seriesId = runId;
  const manifest = parseManifest({
    v: 1, seriesId, mode: 'replay',
    modelSku: 'SIMULATION synthetic LLM rates (not market data)',
    llmSource: 'https://github.com/nesu-code/Hedgent/blob/main/apps/server/src/sim/e2e.ts',
    gpuSku: 'SIMULATION synthetic GPU rates (not market data)',
    gpuSource: 'https://github.com/nesu-code/Hedgent/blob/main/apps/server/src/sim/e2e.ts',
    inputTokens: 1000, outputTokens: 500,
    baselineInputRateMicros: BASE.input.toString(),
    baselineOutputRateMicros: BASE.output.toString(),
    baselineGpuHourlyMicros: BASE.gpu.toString(),
    expiry, observationWindowSeconds: 600, maxAgeSeconds: 1800,
    lowerE6: LOWER_E6.toString(), upperE6: UPPER_E6.toString(),
  });

  const port = 3100 + Math.floor(Math.random() * 800);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HEDGENT_DB_PATH: path.join(runDir, 'hedgent.sqlite'),
    HEDGENT_SIGNATURE_DIR: path.join(runDir, 'signatures'),
    HEDGENT_MARKET_ADDRESS: market,
    HEDGENT_PUBLIC_ORIGIN: `http://localhost:${port}`,
    PORT: String(port),
    INFERENCE_PRICE_MICROS: INFERENCE_PRICE_MICROS.toString(),
    SNAPSHOT_BUYER_ID: '', SNAPSHOT_PAYEE_ID: '', SNAPSHOT_PRICE_MICROS: '',
  };

  const openFile = path.join(runDir, 'index-open.json');
  const open = writeIndexInput(manifest, 0, openFile);
  await cliOk('publish-index', [openFile], env, 'publish opening index');
  log('opening index', { indexE6: open.indexE6 });

  const server: ChildProcess = spawn(TSX, ['src/index.ts'], { cwd: SERVER_DIR, env, stdio: 'ignore' });
  const api = `http://localhost:${port}`;
  for (let i = 0; i < 30; i++) {
    try { if ((await fetch(`${api}/healthz`)).ok) break; } catch { /* booting */ }
    await sleep(500);
  }
  log('server', api);

  try {
    // 3. Maker inventory: mint pairs, approve claims for fills.
    await approve(maker, USDC, market, MAKER_PAIRS * 1_000_000n, 'maker approve USDC');
    await send(maker, 'maker mintPair', { address: market, abi: SIM_ABI, functionName: 'mintPair', args: [MAKER_PAIRS] });
    await approve(maker, longToken, market, MAKER_PAIRS, 'maker approve LONG');
    await approve(maker, shortToken, market, MAKER_PAIRS, 'maker approve SHORT');

    // 4. Participant wallet (plays a browser wallet; key stays in the run dir).
    const userKey = generatePrivateKey();
    writeFileSync(path.join(runDir, 'participant.key'), userKey, { mode: 0o600 });
    const user = walletForKey(userKey);
    const userAddr = user.account.address;
    const hbarTx = await hedger.wallet.sendTransaction({ account: hedger.account, chain: hedger.wallet.chain, to: userAddr, value: parseEther(USER_HBAR) });
    await client.waitForTransactionReceipt({ hash: hbarTx });
    log('fund participant HBAR', { userAddr, hbar: USER_HBAR, tx: hbarTx });
    await send(maker, 'fund participant USDC', { address: USDC, abi: SIM_ABI, functionName: 'transfer', args: [userAddr, USER_USDC] });

    // 4a. Participant mints a pair.
    await approve(user, USDC, market, 1_000_000n + LONG_QUOTE_MICROS, 'user approve USDC');
    await send(user, 'user mintPair(1)', { address: market, abi: SIM_ABI, functionName: 'mintPair', args: [1n] });

    // 4b. Participant buys one LONG from a maker quote bound to their address.
    const validUntil = expiry - 30;
    const nonceBase = BigInt(Date.now());
    const userQuote = JSON.parse(await cliOk('quote', ['LONG', '1', LONG_QUOTE_MICROS.toString(), String(validUntil), (nonceBase + 1n).toString(), userAddr], env, 'maker signs quote → user'))[0];
    await send(user, 'user fill LONG', {
      address: market, abi: HEDGENT_MARKET_ABI, functionName: 'fill',
      args: [{ side: 0, maxUnits: 1n, unitPriceMicros: LONG_QUOTE_MICROS, validUntil: BigInt(validUntil), nonce: BigInt(userQuote.nonce), taker: userAddr }, userQuote.signature, 1n, LONG_QUOTE_MICROS],
    });
    log('user holdings', { LONG: await bal(longToken, userAddr), SHORT: await bal(shortToken, userAddr), USDC: usdc(await bal(USDC, userAddr)) });

    // 5. AI hedger: paid inference → model decision (HCS) → bounded fill.
    await approve(hedger, USDC, market, SHORT_QUOTE_MICROS, 'hedger approve USDC');
    const jobId = crypto.randomUUID();
    await cliUntil('pay-inference', [jobId], env, 'hedger pays x402 inference', (o) => o.includes('"status":200'));
    const hq = [
      ...JSON.parse(await cliOk('quote', ['LONG', '1', LONG_QUOTE_MICROS.toString(), String(validUntil), (nonceBase + 2n).toString(), hedger.account.address], env, 'maker signs LONG → hedger')),
      ...JSON.parse(await cliOk('quote', ['SHORT', '1', SHORT_QUOTE_MICROS.toString(), String(validUntil), (nonceBase + 3n).toString(), hedger.account.address], env, 'maker signs SHORT → hedger')),
    ];
    const quotesFile = path.join(runDir, 'hedger-quotes.json');
    writeFileSync(quotesFile, JSON.stringify(hq));
    const hedge = await cli('market', ['hedge', seriesId, jobId, quotesFile], env);
    log('agent hedge', (hedge.code === 0 ? hedge.out : hedge.err).split('\n').pop() ?? '');
    let hedgeFilled = false;
    if (hedge.code === 0 && hedge.out.includes('"outcome":"submitted"')) {
      await cliUntil('market', ['reconcile', jobId], env, 'reconcile fill', (o) => o.includes('"outcome":"filled"'));
      hedgeFilled = true;
    }

    // 6. Expiry → settlement observation → settle.
    await waitUntilChain(expiry + 2, 'waiting for expiry');
    const settleFile = path.join(runDir, 'index-settle.json');
    const settleIdx = writeIndexInput(manifest, MOVE_PCT, settleFile);
    const pubOut = await cliOk('publish-index', [settleFile], env, 'publish settlement index');
    const evidenceHash = /0x[0-9a-f]{64}/.exec(pubOut)?.[0];
    if (!evidenceHash) throw new Error('no evidence hash from publish-index');
    log('settlement index', { indexE6: settleIdx.indexE6, movePct: MOVE_PCT });
    await cliOk('market', ['settle', seriesId, evidenceHash], env, 'publisher settle');
    await cliUntil('market', ['reconcile-action', `settle:${seriesId}`], env, 'reconcile settle', (o) => o.includes('"outcome":"confirmed"'));
    const [longPay, shortPay] = await client.readContract({ address: market, abi: HEDGENT_MARKET_ABI, functionName: 'payouts' });
    log('payouts per claim', { LONG: usdc(longPay), SHORT: usdc(shortPay) });

    // 7. Redemptions for every holder.
    const userLong = await bal(longToken, userAddr);
    const userShort = await bal(shortToken, userAddr);
    const userBefore = await bal(USDC, userAddr);
    await approve(user, longToken, market, userLong, 'user approve LONG');
    await approve(user, shortToken, market, userShort, 'user approve SHORT');
    await send(user, 'user redeem LONG', { address: market, abi: HEDGENT_MARKET_ABI, functionName: 'redeem', args: [0, userLong] });
    await send(user, 'user redeem SHORT', { address: market, abi: HEDGENT_MARKET_ABI, functionName: 'redeem', args: [1, userShort] });
    const userGot = (await bal(USDC, userAddr)) - userBefore;
    const userExpected = userLong * longPay + userShort * shortPay;
    log('user redeemed', { got: usdc(userGot), expected: usdc(userExpected) });
    if (userGot !== userExpected) throw new Error('participant payout mismatch');

    if (hedgeFilled) {
      const side = execFileSync('sqlite3', [env.HEDGENT_DB_PATH!, `select side from hedge_runs where job_id='${jobId}'`], { encoding: 'utf8' }).trim();
      await approve(hedger, side === 'LONG' ? longToken : shortToken, market, 1n, `hedger approve ${side}`);
      await cliOk('market', ['redeem', jobId], env, 'hedger redeem');
      await cliUntil('market', ['reconcile-action', `redeem:${jobId}`], env, 'reconcile redeem', (o) => o.includes('"outcome":"confirmed"'));
    }

    // Maker redeems leftover inventory so the run does not strand collateral.
    for (const [side, token] of [[0, longToken], [1, shortToken]] as const) {
      const units = await bal(token, maker.account.address);
      if (units === 0n) continue;
      await approve(maker, token, market, units, `maker approve ${side === 0 ? 'LONG' : 'SHORT'}`);
      await send(maker, `maker redeem ${side === 0 ? 'LONG' : 'SHORT'} x${units}`, { address: market, abi: HEDGENT_MARKET_ABI, functionName: 'redeem', args: [side, units] });
    }

    // Return the participant's test USDC to the maker so repeated runs do not leak funds.
    const userLeft = await bal(USDC, userAddr);
    if (userLeft > 0n) await send(user, 'sweep participant USDC', { address: USDC, abi: SIM_ABI, functionName: 'transfer', args: [maker.account.address, userLeft] });

    // 8. What the user sees: the public proof and the vault drained to zero.
    const proof = await (await fetch(`${api}/v1/proof/${seriesId}`)).json() as { hedgeRuns: { state: string; decision: { side: string; reason: string } | null; billComparisonMicros: string | null; billComparisonMode: string | null }[]; settlement: { state: string } | null };
    const vault = await bal(USDC, market);
    const summary = {
      runId, market, seriesId, api,
      hashscan: contractLink(market),
      settlementIndexE6: settleIdx.indexE6,
      payouts: { LONG: usdc(longPay), SHORT: usdc(shortPay) },
      participant: { address: userAddr, redeemed: usdc(userGot) },
      agent: proof.hedgeRuns.map((r) => ({ state: r.state, side: r.decision?.side, reason: r.decision?.reason, netBill: r.billComparisonMicros && usdc(BigInt(r.billComparisonMicros)), mode: r.billComparisonMode })),
      settlement: proof.settlement?.state,
      vaultUsdcLeft: usdc(vault),
      seconds: Math.round((Date.now() - t0) / 1000),
    };
    log('summary', summary);
    writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify({ summary, timeline }, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 1));
    if (vault !== 0n) throw new Error(`vault still holds ${usdc(vault)} USDC after all redemptions`);
    console.log(`\nPASS — ${summary.seconds}s. Console: run web with HEDGENT_API=${api}, open /app.`);
  } finally {
    writeFileSync(path.join(runDir, 'timeline.json'), JSON.stringify(timeline, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 1));
    if (!KEEP_SERVER) server.kill();
    else log('server kept running', api);
  }
}

main().catch((err) => {
  log('FAIL', err instanceof Error ? err.message : String(err));
  writeFileSync(path.join(runDir, 'timeline.json'), JSON.stringify(timeline, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 1));
  process.exit(1);
});

