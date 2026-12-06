/**
 * Private operator CLI for the executable hedge lifecycle:
 *
 *   tsx src/cli/market.ts hedge <seriesId> <jobId> <quotes.json>
 *   tsx src/cli/market.ts approve <jobId>   (human approval of a large order)
 *   tsx src/cli/market.ts deny <jobId>
 *   tsx src/cli/market.ts reconcile <jobId>
 *   tsx src/cli/market.ts settle <seriesId> <evidenceHash>   (v3: collects the publisher quorum's signatures, relayer pays gas)
 *   tsx src/cli/market.ts void <seriesId>   (v3: anyone, only after the settlement deadline)
 *   tsx src/cli/market.ts redeem <jobId>
 *   tsx src/cli/market.ts reconcile-action <actionKey>
 *
 * Honesty rules: locked states are never auto-cleared, nothing is retried
 * blindly, a receipt that is pending or missing fails closed (budget stays
 * committed), and a successful receipt without the exact expected event stays
 * unresolved for operator inspection. No approvals are ever created here.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { decodeEventLog, encodeFunctionData, keccak256, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { hederaTestnet } from 'viem/chains';
import { readMarket } from '../market/store.js';
import { publisherKeysFromEnv } from '../market/observation.js';
import { settleV3, voidV3, V3ActionError, type V3Chain } from '../market/v3-actions.js';
import { readPayment } from '../state/db.js';
import { confirmHederaPayment } from '../payments/hedera-settlement.js';
import { readManifest, readSnapshot, latestAnchoredSnapshot, listAnchoredSnapshots } from '../benchmark/store.js';
import { publishHcs } from '../chain/hcs.js';
import {
  HEDGENT_MARKET_ABI,
  HEDGENT_MARKET_V3_ABI,
  ERC20_ABI,
  ZERO_ADDRESS,
  feeMicrosFor,
  hasOrderBook,
  parseRelayerKey,
  type OnchainMarketConfig,
  encodeFill,
  parseMarketAddress,
  parsePrivateKey,
  parseQuotes,
  publicClient,
  readMarketConfig,
  assertMarketMatchesManifest,
  requireTestnet,
  verifyQuote,
  verifySignerAccount,
  type VerifiedQuote,
} from '../chain/market.js';
import { maxHedgeUnits, sizingBillBasis } from '../agent/policy.js';
import { fetchPerpContext, perpCoinFor } from '../agent/perp-context.js';
import { decideSide, type DecisionResult } from '../agent/decision.js';
import { computeSignals } from '../agent/signals.js';
import { resolveLlmConfig } from '../llm/gateway.js';
import {
  claimHedgeRun,
  committedSpendMicros,
  withBudgetLock,
  readRun,
  recordDecision,
  recordRejection,
  recordPendingApproval,
  approveRun,
  denyRun,
  reserveApprovedRun,
  reserveRun,
  recordSubmission,
  setRunMaker,
  recordFilled,
  recordReverted,
  readAction,
  reserveAction,
  recordActionSubmission,
  recordActionConfirmed,
  recordActionReverted,
  recordExposureRun,
  readExposureRun,
  type ExposureRun,
} from '../agent/store.js';
import { fail, requiredEnv, positiveIntEnv, openOperatorDb, nowSeconds } from './common.js';

/** Exposure handed over by the agent loop: all three variables or none. */
function exposureFromEnv(env: NodeJS.ProcessEnv): ExposureRun | null {
  const { HEDGE_EXPOSURE_ID: id, HEDGE_EXPOSURE_SIDE: side, HEDGE_TARGET_UNITS: target } = env;
  if (!id && !side && !target) return null;
  if (!id || (side !== 'LONG' && side !== 'SHORT') || !target || !/^[1-9][0-9]{0,14}$/.test(target)) {
    fail('HEDGE_EXPOSURE_ID, HEDGE_EXPOSURE_SIDE (LONG|SHORT) and HEDGE_TARGET_UNITS (positive integer) must be set together');
  }
  return { exposureId: id!, side: side as 'LONG' | 'SHORT', targetUnits: Number(target) };
}

async function chainNow(client: ReturnType<typeof publicClient>): Promise<number> {
  const block = await client.getBlock();
  return Number(block.timestamp);
}

function validateSnapshotFreshness(
  manifest: { mode: 'live' | 'replay'; maxAgeSeconds: number },
  snapshot: { observedAt: number; sourceObservedAt: number },
  now: number
): void {
  if (snapshot.observedAt > now) throw new Error('snapshot observation is in the future');
  if (now - snapshot.observedAt > manifest.maxAgeSeconds) throw new Error('snapshot observation is stale');
  if (manifest.mode === 'live' && now - snapshot.sourceObservedAt > manifest.maxAgeSeconds) {
    throw new Error('live snapshot source reading is stale');
  }
}

async function signAndSend(
  client: ReturnType<typeof publicClient>,
  key: Hex,
  to: Address,
  data: Hex,
  persist: (txHash: string, nonce: number) => void
): Promise<string> {
  await requireTestnet(client);
  const account = privateKeyToAccount(key);
  const nonce = await client.getTransactionCount({ address: account.address, blockTag: 'pending' });
  const prepared = await client.prepareTransactionRequest({
    account,
    chain: hederaTestnet,
    to,
    data,
    nonce,
  });
  const serialized = await account.signTransaction(prepared as never);
  const txHash = keccak256(serialized);
  persist(txHash, nonce); // must succeed before broadcast; a failure here prevents sending
  try {
    const returned = await client.sendRawTransaction({ serializedTransaction: serialized });
    if (returned.toLowerCase() !== txHash.toLowerCase()) {
      console.log(JSON.stringify({ txHash, returnedHash: returned, note: 'RPC returned a different hash; reconcile by the persisted hash only' }));
    }
  } catch {
    // uncertain broadcast — the hash is persisted; reconcile by exact hash only
    console.log(JSON.stringify({ txHash, note: 'broadcast outcome uncertain; reconcile by exact hash' }));
  }
  return txHash;
}

async function cmdHedge(seriesId: string, jobId: string, quotesFile: string): Promise<void> {
  const env = process.env;
  const riskBps = positiveIntEnv(env, 'HEDGE_RISK_BPS');
  if (riskBps > 10_000n) fail('HEDGE_RISK_BPS must be within 1..10000');
  const budgetMicros = positiveIntEnv(env, 'HEDGE_BUDGET_MICROS');
  const maxOrderMicros = positiveIntEnv(env, 'HEDGE_MAX_ORDER_MICROS');
  const maxOrderUnits = positiveIntEnv(env, 'HEDGE_MAX_ORDER_UNITS');
  const approvalAboveMicros = env.HEDGE_APPROVAL_ABOVE_MICROS ? positiveIntEnv(env, 'HEDGE_APPROVAL_ABOVE_MICROS') : null;
  const hedgerKey = parsePrivateKey(env, 'HEDGER_PRIVATE_KEY');
  const payerAccountId = requiredEnv(env, 'INFERENCE_PAYER_ID');
  const llm = resolveLlmConfig(env);
  const decisionModel = requiredEnv(env, 'DECISION_MODEL');
  if (!env.HCS_ACCOUNT_ID || !env.HCS_PRIVATE_KEY || !env.HCS_TOPIC_ID) {
    fail('HCS env required: decisions are anchored before any fill');
  }
  const marketAddress = parseMarketAddress(env);

  const db = openOperatorDb(env);
  // A parked order is resumed only after `market approve`; until then re-running is a no-op.
  const existing = readRun(db, jobId);
  if (existing?.state === 'PENDING_APPROVAL') {
    console.log(JSON.stringify({ jobId, outcome: 'pending_approval' }));
    return;
  }
  const approved = existing?.state === 'APPROVED' ? existing : null;
  if (approved && (approved.seriesId !== seriesId || approved.marketAddress !== marketAddress.toLowerCase())) {
    fail('approved run belongs to a different series or market');
  }
  // A stored link wins, so an approved run keeps the cap it was sized under.
  const exposure = readExposureRun(db, jobId) ?? exposureFromEnv(env);
  const client = publicClient();
  await requireTestnet(client);

  const payment = readPayment(db, 'inference', jobId);
  if (!payment) fail('no inference payment row for this job');
  if (payment.state !== 'FULFILLED') fail(`payment is ${payment.state}, not FULFILLED`);
  if (payment.payer !== payerAccountId) fail('payment payer is not the configured hedger account');
  let confirmed;
  try {
    confirmed = await confirmHederaPayment(payment.txId, {
      payerAccountId: payment.payer,
      payeeAccountId: payment.payee,
      amountMicros: payment.amountMicros,
    });
  } catch {
    fail('mirror reconfirmation unavailable; refusing to hedge on unverified payment');
  }
  if (!confirmed) fail('mirror no longer confirms this payment; refusing to hedge');

  const manifest = readManifest(db, seriesId);
  if (!manifest) fail(`no frozen manifest for series ${seriesId}`);
  // The agent buys a snapshot over x402 first and pins the decision to exactly
  // that purchased round; otherwise the latest anchored snapshot is used.
  const pinned = env.HEDGE_SNAPSHOT_EVIDENCE_HASH?.trim();
  const found = pinned ? readSnapshot(db, pinned) : latestAnchoredSnapshot(db, seriesId);
  if (!found || !found.anchor || (pinned && found.seriesId !== seriesId)) {
    fail(pinned ? 'purchased snapshot is not an anchored snapshot of this series' : 'no anchored snapshot for series');
  }
  const snapshot = { ...found, anchor: found.anchor };
  try {
    validateSnapshotFreshness(manifest, snapshot, nowSeconds());
  } catch (err) {
    fail(err instanceof Error ? err.message : 'snapshot not fresh');
  }

  // The registry records the contract version at creation; an unregistered market is read as v1.
  const version = readMarket(db, marketAddress)?.version ?? 1;
  const config = await readMarketConfig(client, marketAddress, version);
  assertMarketMatchesManifest(config, manifest);
  if (config.settled) fail('market already settled');

  const hedger = privateKeyToAccount(hedgerKey).address;
  await verifySignerAccount(payerAccountId, hedger);

  let rawQuotes: unknown;
  try {
    rawQuotes = JSON.parse(readFileSync(path.resolve(quotesFile), 'utf8'));
  } catch {
    fail('cannot read/parse quotes file');
  }
  const quotes = parseQuotes(rawQuotes, version);
  const chainTime = await chainNow(client);
  if (chainTime >= Number(config.expiry)) fail('market expired');
  const verified: Partial<Record<'LONG' | 'SHORT', VerifiedQuote>> = {};
  for (const quote of quotes) {
    try {
      verified[quote.side] = await verifyQuote(client, marketAddress, config, quote, hedger, chainTime);
    } catch {
      verified[quote.side] = undefined; // unavailable, never fatal at this stage
    }
  }

  // The single sizing rule: proportional to the paid bill (or the exposure target when a profile is active), then every cap.
  const sizeFor = (q: VerifiedQuote, committedMicros: bigint): bigint => {
    const remaining = budgetMicros - committedMicros;
    const units = maxHedgeUnits({
      paidMicros: sizingBillBasis(payment.amountMicros, exposure !== undefined),
      riskBps,
      orderSpendMicros: maxOrderMicros,
      budgetRemainingMicros: remaining > 0n ? remaining : 0n,
      walletSpendableMicros: q.takerCollateral,
      orderUnits: maxOrderUnits,
      quoteMaxUnits: q.quote.maxUnits,
      availableClaims: q.makerClaims,
      // v3: the taker also pays the fee on top, so size on the fee-inclusive price.
      unitPriceMicros: config.feeBps ? q.quote.unitPriceMicros + feeMicrosFor(q.quote.unitPriceMicros, config.feeBps) : q.quote.unitPriceMicros,
    });
    // With an exposure profile, never exceed what is left of its target.
    return exposure && units > BigInt(exposure.targetUnits) ? BigInt(exposure.targetUnits) : units;
  };

  // Pre-model availability: a side is only signalled as available when the
  // deterministic policy would size it above zero with current committed budget.
  const preCommitted = withBudgetLock(db, () => committedSpendMicros(db, seriesId));
  const sizable = (side: 'LONG' | 'SHORT'): boolean => {
    if (exposure && side !== exposure.side) return false;
    const candidate = verified[side];
    return candidate !== undefined && sizeFor(candidate, preCommitted) > 0n;
  };
  const longAvailable = sizable('LONG');
  const shortAvailable = sizable('SHORT');

  const claimed = approved !== null || claimHedgeRun(db, {
    paymentTx: payment.txId,
    jobId,
    seriesId,
    evidenceHash: snapshot.evidenceHash,
    manifestHash: snapshot.manifestHash,
    marketAddress: marketAddress.toLowerCase(),
    taker: hedger.toLowerCase(),
    // v2 has no single maker: pinned to the chosen quote's maker below.
    maker: (hasOrderBook(version) ? ZERO_ADDRESS : config.maker).toLowerCase(),
  });
  if (!claimed) fail('job already claimed, another run or market action active; inspect manually');
  if (exposure) recordExposureRun(db, jobId, exposure);

  const reject = (guard: string, decision?: DecisionResult): never => {
    recordRejection(db, jobId, guard, decision ? { side: decision.side, reason: decision.reason } : undefined);
    fail(`rejected: ${guard}`);
  };

  let decision: DecisionResult;
  if (approved) {
    // Same decided side as approved; the model is never re-asked.
    decision = { side: approved.side as 'LONG' | 'SHORT', reason: approved.reason ?? '' };
  } else try {
    // Read-only context; never throws and returns null on any failure, so it cannot block the cycle.
    const perp = await fetchPerpContext(perpCoinFor(manifest.underlying));
    decision = await decideSide(
      {
        ...(perp ? { perp } : {}),
        mode: manifest.mode,
        indexE6: snapshot.indexE6,
        lowerE6: manifest.lowerE6,
        upperE6: manifest.upperE6,
        longQuoteAvailable: longAvailable,
        shortQuoteAvailable: shortAvailable,
        ...(exposure ? { allowedSide: exposure.side } : {}),
        signals: computeSignals({
          history: listAnchoredSnapshots(db, seriesId),
          indexE6: snapshot.indexE6,
          lowerE6: manifest.lowerE6,
          upperE6: manifest.upperE6,
          expiry: Number(config.expiry),
          now: nowSeconds(),
          longQuoteMicros: verified.LONG?.quote.unitPriceMicros,
          shortQuoteMicros: verified.SHORT?.quote.unitPriceMicros,
          budgetRemainingMicros: budgetMicros > preCommitted ? budgetMicros - preCommitted : 0n,
        }),
      },
      decisionModel,
      llm
    );
  } catch {
    reject('decision provider invalid or unavailable');
  }

  if (decision!.side === 'HOLD') {
    let anchor;
    try {
      anchor = await publishHcs(
        {
          v: 1, kind: 'decision', seriesId, jobId, paymentTx: payment.txId,
          evidenceHash: snapshot.evidenceHash, side: 'HOLD', reason: decision!.reason, units: '0', outcome: 'hold',
        },
        env
      );
    } catch {
      reject('HCS hold anchor failed', decision!);
    }
    recordDecision(db, jobId, { side: 'HOLD', reason: decision!.reason, anchorJson: JSON.stringify(anchor!) });
    console.log(JSON.stringify({ jobId, outcome: 'hold' }));
    return;
  }

  const side = decision!.side as 'LONG' | 'SHORT';
  const candidate = verified[side];
  if (!candidate) reject(`no valid ${side} quote available`, decision!);
  if (hasOrderBook(version)) {
    // The fill pays and delivers from the quote's own maker; pin the run to it, and an
    // approved order may only be filled against the maker that was approved.
    const quoteMaker = candidate!.quote.maker!.toLowerCase();
    if (approved) {
      if (approved.maker !== quoteMaker) reject('quote maker changed since approval; refusing to fill a different order', decision!);
    } else if (!setRunMaker(db, jobId, quoteMaker)) {
      reject('could not pin the run to the quote maker', decision!);
    }
  }

  const unitPrice = candidate!.quote.unitPriceMicros;
  const reservation = withBudgetLock(db, () => {
    const units = sizeFor(candidate!, committedSpendMicros(db, seriesId));
    if (units <= 0n) return { units, reserved: false };
    const total = units * unitPrice;
    const quoteNonce = candidate!.quote.nonce.toString();
    if (approved) {
      // Exactly what the human approved on the same evidence, or nothing.
      if (approved.evidenceHash !== snapshot.evidenceHash || units !== approved.units || total !== approved.totalMicros || quoteNonce !== approved.quoteNonce) {
        return { units, reserved: false, changed: true };
      }
      return { units, reserved: reserveApprovedRun(db, jobId) };
    }
    if (approvalAboveMicros !== null && total > approvalAboveMicros) return { units, reserved: false, needsApproval: true };
    return { units, reserved: reserveRun(db, jobId, { units, totalMicros: total, quoteNonce }) };
  });
  if ('needsApproval' in reservation) {
    let pendingAnchor;
    try {
      pendingAnchor = await publishHcs(
        {
          v: 1, kind: 'decision', seriesId, jobId, paymentTx: payment.txId,
          evidenceHash: snapshot.evidenceHash, side, reason: decision!.reason, units: reservation.units.toString(), outcome: 'pending_approval',
        },
        env
      );
    } catch {
      reject('HCS pending-approval anchor failed; nothing filled', decision!);
    }
    recordPendingApproval(db, jobId, {
      side,
      reason: decision!.reason,
      units: reservation.units,
      totalMicros: reservation.units * unitPrice,
      quoteNonce: candidate!.quote.nonce.toString(),
      anchorJson: JSON.stringify(pendingAnchor!),
    });
    console.log(JSON.stringify({ jobId, outcome: 'pending_approval', side, units: reservation.units.toString(), totalMicros: (reservation.units * unitPrice).toString() }));
    return;
  }
  if ('changed' in reservation) reject('quote or sizing changed since approval; refusing to fill a different order', decision!);
  if (!reservation.reserved || reservation.units <= 0n) reject('size is zero or reservation lost to concurrency', decision!);
  const units = reservation.units;
  const totalMicros = units * unitPrice;

  let anchor;
  try {
    anchor = await publishHcs(
      {
        v: 1, kind: 'decision', seriesId, jobId, paymentTx: payment.txId,
        evidenceHash: snapshot.evidenceHash, side, reason: decision!.reason, units: units.toString(), outcome: 'fill',
      },
      env
    );
  } catch {
    reject('HCS decision anchor failed; nothing filled', decision!);
  }
  recordDecision(db, jobId, { side, reason: decision!.reason, anchorJson: JSON.stringify(anchor!) });

  // Close to signing: freshness, market timing and inventory are revalidated.
  // Any drift since anchoring rejects — the anchor never reports one size
  // while another is filled.
  try {
    validateSnapshotFreshness(manifest, snapshot, nowSeconds());
  } catch (err) {
    reject(err instanceof Error ? err.message : 'snapshot no longer fresh', decision!);
  }
  const signTime = await chainNow(client);
  if (signTime >= Number(config.expiry)) reject('market expired before signing', decision!);
  const recheck = await verifyQuote(client, marketAddress, config, candidate!.quote, hedger, signTime).catch(() => null);
  if (!recheck) reject('quote no longer valid after decision anchoring', decision!);
  // Exclude this run's own reservation from the committed budget.
  const refreshed = withBudgetLock(db, () => sizeFor(recheck!, committedSpendMicros(db, seriesId) - totalMicros));
  if (refreshed !== units) reject('inputs changed after HCS anchoring; refusing to fill a different size', decision!);

  // Version-aware calldata: the v2 tuple carries the quote's maker, so the contract
  // verifies the signature and pulls inventory from exactly that account.
  // v3: maxTotalMicros caps price plus the taker fee.
  const data = encodeFill(version, candidate!.quote, units, totalMicros + (config.feeBps ? feeMicrosFor(totalMicros, config.feeBps) : 0n));
  try {
    await client.call({ account: hedger, to: marketAddress, data });
  } catch {
    reject('fill simulation failed; nothing broadcast', decision!);
  }
  const txHash = await signAndSend(client, hedgerKey, marketAddress, data, (hash, nonce) =>
    recordSubmission(db, jobId, hash, nonce)
  );
  console.log(JSON.stringify({ jobId, outcome: 'submitted', txHash, units: units.toString(), totalMicros: totalMicros.toString() }));
}

function cmdApproval(action: 'approve' | 'deny', jobId: string): void {
  const db = openOperatorDb(process.env);
  try {
    const outcome = action === 'approve' ? approveRun(db, jobId) : denyRun(db, jobId);
    console.log(JSON.stringify({ jobId, outcome }));
  } catch {
    fail(`job is not awaiting approval; cannot ${action}`);
  }
}

async function cmdReconcile(jobId: string): Promise<void> {
  const env = process.env;
  const db = openOperatorDb(env);
  const client = publicClient();
  await requireTestnet(client);

  const run = readRun(db, jobId);
  if (!run) fail('no hedge run for this job');
  if (run.state !== 'SUBMITTED') fail(`run is ${run.state}; only SUBMITTED reconciles`);
  if (!run.txHash) fail('run has no persisted tx hash; fail closed');

  // Stored exact addresses only — reconciliation never depends on keys or env.
  const marketAddress = run.marketAddress as Address;

  let receipt;
  try {
    receipt = await client.getTransactionReceipt({ hash: run.txHash as Hex });
  } catch {
    fail('receipt not found or pending; failing closed — budget stays committed');
  }
  if (receipt!.transactionHash.toLowerCase() !== run.txHash.toLowerCase()) {
    fail('receipt hash mismatch; unresolved — inspect manually');
  }
  if (receipt!.status === 'reverted') {
    recordReverted(db, jobId);
    fail('transaction reverted; run marked REVERTED (job cannot be replayed)');
  }

  let matched: { side: number; units: bigint; totalMicros: bigint; taker: string; maker: string; nonce: bigint } | null = null;
  for (const log of receipt!.logs) {
    if (log.address.toLowerCase() !== marketAddress.toLowerCase()) continue;
    try {
      // v3 TradeFilled carries feeMicros (a different topic), so try its ABI first.
      const decoded = decodeAnyMarketLog(log);
      if (decoded.eventName !== 'TradeFilled') continue;
      matched = decoded.args as { taker: string; maker: string; nonce: bigint; side: number; units: bigint; totalMicros: bigint };
    } catch {
      // unrelated log
    }
  }
  if (!matched) fail('receipt success but no TradeFilled event from the market; unresolved — inspect manually');
  const expectedSide = run.side === 'LONG' ? 0 : 1;
  if (
    matched!.taker.toLowerCase() !== run.taker ||
    matched!.maker.toLowerCase() !== run.maker ||
    matched!.nonce.toString() !== run.quoteNonce ||
    matched!.side !== expectedSide ||
    run.units === null ||
    matched!.units !== run.units ||
    run.totalMicros === null ||
    matched!.totalMicros !== run.totalMicros
  ) {
    fail('TradeFilled event fields do not match the stored run; unresolved — inspect manually');
  }

  const block = await client.getBlock({ blockNumber: receipt!.blockNumber });
  const gasPrice = receipt!.effectiveGasPrice;
  recordFilled(db, jobId, {
    filledAt: Number(block.timestamp),
    networkFeeTinybars: null, // hashio receipts do not represent HBAR fees reliably
    gasFeeWeiDecimal: gasPrice !== undefined ? (receipt!.gasUsed * gasPrice).toString() : null,
  });
  console.log(JSON.stringify({ jobId, outcome: 'filled', txHash: run.txHash }));
}

type AnyLog = { data: Hex; topics: [Hex, ...Hex[]] | [] };

/** Decode a market log with the v3 ABI (fee-bearing TradeFilled, Voided), falling back to the v1/v2 ABI. */
function decodeAnyMarketLog(log: AnyLog) {
  try {
    return decodeEventLog({ abi: HEDGENT_MARKET_V3_ABI, data: log.data, topics: log.topics });
  } catch {
    return decodeEventLog({ abi: HEDGENT_MARKET_ABI, data: log.data, topics: log.topics });
  }
}

/** Real-chain adapter for the v3 settle/void flow; `relayerKey` only pays gas. */
function v3Chain(client: ReturnType<typeof publicClient>, relayerKey: Hex, marketAddress: Address): V3Chain {
  const relayer = privateKeyToAccount(relayerKey).address;
  return {
    config: (): Promise<OnchainMarketConfig> => readMarketConfig(client, marketAddress, 3),
    now: () => chainNow(client),
    simulate: async (data) => { await client.call({ account: relayer, to: marketAddress, data }); },
    send: (data, persist) => signAndSend(client, relayerKey, marketAddress, data, persist),
  };
}

async function cmdSettleV3(evidenceHash: string): Promise<void> {
  const env = process.env;
  const marketAddress = parseMarketAddress(env);
  const db = openOperatorDb(env);
  const market = readMarket(db, marketAddress);
  if (!market) fail('market is not registered');
  const client = publicClient();
  await requireTestnet(client);
  try {
    const r = await settleV3(db, market!, evidenceHash, publisherKeysFromEnv(env), v3Chain(client, parseRelayerKey(env), marketAddress));
    console.log(JSON.stringify({ actionKey: r.actionKey, outcome: 'submitted', txHash: r.txHash, signers: r.signers }));
  } catch (err) {
    fail(err instanceof V3ActionError ? err.message : 'unexpected settle error; inspect state manually before any retry');
  }
}

async function cmdVoid(seriesId: string): Promise<void> {
  const env = process.env;
  const marketAddress = parseMarketAddress(env);
  const db = openOperatorDb(env);
  const market = readMarket(db, marketAddress);
  if (!market || market.version !== 3 || market.seriesId !== seriesId) fail('not a registered v3 market of this series');
  const client = publicClient();
  await requireTestnet(client);
  try {
    const r = await voidV3(db, market!, v3Chain(client, parseRelayerKey(env), marketAddress));
    console.log(JSON.stringify({ actionKey: r.actionKey, outcome: 'submitted', txHash: r.txHash }));
  } catch (err) {
    fail(err instanceof V3ActionError ? err.message : 'unexpected void error; inspect state manually before any retry');
  }
}

async function cmdSettle(seriesId: string, evidenceHash: string): Promise<void> {
  const env = process.env;
  const marketAddress = parseMarketAddress(env);
  if (readMarket(openOperatorDb(env), marketAddress)?.version === 3) return cmdSettleV3(evidenceHash);
  const publisherKey = parsePrivateKey(env, 'PUBLISHER_PRIVATE_KEY');
  const db = openOperatorDb(env);
  const client = publicClient();
  await requireTestnet(client);

  const snapshot = readSnapshot(db, evidenceHash as `0x${string}`);
  if (!snapshot) fail('no stored benchmark snapshot for this evidence hash');
  if (snapshot.seriesId !== seriesId) fail('snapshot series mismatch');
  if (!snapshot.anchor) fail('snapshot is not HCS-anchored; refusing to settle on it');
  const manifest = readManifest(db, seriesId);
  if (!manifest) fail('no frozen manifest for series');

  const config = await readMarketConfig(client, marketAddress, readMarket(db, marketAddress)?.version ?? 1);
  assertMarketMatchesManifest(config, manifest);
  if (config.settled) fail('market already settled');
  const publisher = privateKeyToAccount(publisherKey).address;
  if (publisher.toLowerCase() !== config.publisher.toLowerCase()) fail('publisher key does not match contract publisher');

  const expiry = Number(config.expiry);
  const now = await chainNow(client);
  if (!(expiry <= snapshot.observedAt && snapshot.observedAt <= expiry + manifest.observationWindowSeconds)) {
    fail('observation timestamp outside the valid settlement window');
  }
  if (snapshot.observedAt > now) fail('observation timestamp is in the future on-chain');
  if (now < expiry) fail('market not yet expired');
  if (now > Number(config.settlementDeadline)) fail('settlement deadline passed; collateral is locked by design');

  const settleArgs: [bigint, bigint, Hex] = [BigInt(snapshot.indexE6), BigInt(snapshot.observedAt), snapshot.evidenceHash as Hex];
  try {
    await client.simulateContract({
      account: publisher,
      address: marketAddress,
      abi: HEDGENT_MARKET_ABI,
      functionName: 'settle',
      args: settleArgs,
    });
  } catch {
    fail('settle simulation failed; nothing reserved or broadcast');
  }

  const expectedJson = JSON.stringify({
    kind: 'settle',
    market: marketAddress.toLowerCase(),
    evidenceHash: snapshot.evidenceHash,
    indexE6: snapshot.indexE6,
    observedAt: snapshot.observedAt,
  });
  const actionKey = `settle:${seriesId}`;
  if (!reserveAction(db, actionKey, 'settle', expectedJson)) {
    fail('settle action already reserved or another market action active; use reconcile-action');
  }

  const data = encodeFunctionData({ abi: HEDGENT_MARKET_ABI, functionName: 'settle', args: settleArgs });
  const txHash = await signAndSend(client, publisherKey, marketAddress, data, (hash, nonce) =>
    recordActionSubmission(db, actionKey, hash, nonce)
  );
  console.log(JSON.stringify({ actionKey, outcome: 'submitted', txHash }));
}

async function cmdRedeem(jobId: string): Promise<void> {
  const env = process.env;
  const hedgerKey = parsePrivateKey(env, 'HEDGER_PRIVATE_KEY');
  const db = openOperatorDb(env);
  const client = publicClient();
  await requireTestnet(client);

  const run = readRun(db, jobId);
  if (!run) fail('no hedge run for this job');
  if (run.state !== 'FILLED') fail(`run is ${run.state}; only FILLED redeems`);
  if (run.side !== 'LONG' && run.side !== 'SHORT') fail('run has no fillable side recorded');

  const hedger = privateKeyToAccount(hedgerKey).address;
  if (hedger.toLowerCase() !== run.taker) fail('hedger key does not match the stored fill taker');
  const marketAddress = run.marketAddress as Address;
  const config = await readMarketConfig(client, marketAddress, readMarket(db, marketAddress)?.version ?? 1);
  if (!config.settled) fail('market not settled yet');

  const sideNum = run.side === 'LONG' ? 0 : 1;
  const claimToken = run.side === 'LONG' ? config.longToken : config.shortToken;
  if (run.units === null) fail('run has no recorded units');
  const [balance, allowance, payoutPair] = await Promise.all([
    client.readContract({ address: claimToken, abi: ERC20_ABI, functionName: 'balanceOf', args: [hedger] }),
    client.readContract({ address: claimToken, abi: ERC20_ABI, functionName: 'allowance', args: [hedger, marketAddress] }),
    client.readContract({ address: marketAddress, abi: HEDGENT_MARKET_ABI, functionName: 'payouts' }),
  ]);
  if (balance < run.units) fail('held claim balance below filled units');
  if (allowance < run.units) fail('claim allowance to vault below held units; prepare approval manually first');
  const sideMicros = payoutPair[sideNum];
  const expectedPayout = sideMicros * run.units; // zero payout is a legitimate outcome

  const redeemArgs: [number, bigint] = [sideNum, run.units];
  try {
    await client.simulateContract({
      account: hedger,
      address: marketAddress,
      abi: HEDGENT_MARKET_ABI,
      functionName: 'redeem',
      args: redeemArgs,
    });
  } catch {
    fail('redeem simulation failed; nothing reserved or broadcast');
  }

  const expectedJson = JSON.stringify({
    kind: 'redeem',
    market: marketAddress.toLowerCase(),
    account: hedger.toLowerCase(),
    side: sideNum,
    units: run.units.toString(),
    payoutMicros: expectedPayout.toString(),
  });
  const actionKey = `redeem:${jobId}`;
  if (!reserveAction(db, actionKey, 'redeem', expectedJson)) {
    fail('redeem action already reserved or another market action active; use reconcile-action');
  }

  const data = encodeFunctionData({ abi: HEDGENT_MARKET_ABI, functionName: 'redeem', args: redeemArgs });
  const txHash = await signAndSend(client, hedgerKey, marketAddress, data, (hash, nonce) =>
    recordActionSubmission(db, actionKey, hash, nonce)
  );
  console.log(JSON.stringify({ actionKey, outcome: 'submitted', txHash }));
}

async function cmdReconcileAction(actionKey: string): Promise<void> {
  const env = process.env;
  const db = openOperatorDb(env);
  const client = publicClient();
  await requireTestnet(client);

  const action = readAction(db, actionKey);
  if (!action) fail('no such action');
  if (action.state !== 'SUBMITTED') fail(`action is ${action.state}`);
  if (!action.txHash) fail('action has no persisted tx hash; fail closed');

  let expected: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(action.expectedJson);
    if (typeof parsed !== 'object' || parsed === null) throw new Error('bad');
    expected = parsed as Record<string, unknown>;
  } catch {
    fail('stored expectation unreadable; unresolved — inspect manually');
  }
  const marketAddress = typeof expected.market === 'string' ? expected.market : '';
  if (marketAddress.length === 0) fail('stored expectation has no market; unresolved');

  let receipt;
  try {
    receipt = await client.getTransactionReceipt({ hash: action.txHash as Hex });
  } catch {
    fail('receipt not found or pending; failing closed');
  }
  if (receipt!.transactionHash.toLowerCase() !== action.txHash.toLowerCase()) {
    fail('receipt hash mismatch; unresolved — inspect manually');
  }
  if (receipt!.status === 'reverted') {
    recordActionReverted(db, actionKey);
    fail('action reverted; marked REVERTED');
  }

  for (const log of receipt!.logs) {
    if (log.address.toLowerCase() !== marketAddress.toLowerCase()) continue;
    let decoded;
    try {
      decoded = decodeAnyMarketLog(log);
    } catch {
      continue;
    }
    if (action.kind === 'settle' && expected.kind === 'void' && decoded.eventName === 'Voided') {
      const args = decoded.args as { longMicros: bigint; shortMicros: bigint };
      if (args.longMicros !== 500_000n || args.shortMicros !== 500_000n) {
        fail('Voided event fields do not match the even split; unresolved — inspect manually');
      }
      recordActionConfirmed(db, actionKey, JSON.stringify({ voided: true, longMicros: args.longMicros.toString(), shortMicros: args.shortMicros.toString() }));
      console.log(JSON.stringify({ actionKey, outcome: 'confirmed' }));
      return;
    }
    if (action.kind === 'settle' && expected.kind !== 'void' && decoded.eventName === 'Settled') {
      const args = decoded.args as { indexE6: bigint; observedAt: bigint; evidenceHash: string; longMicros: bigint; shortMicros: bigint };
      const exact =
        args.evidenceHash.toLowerCase() === String(expected.evidenceHash).toLowerCase() &&
        args.indexE6.toString() === String(expected.indexE6) &&
        Number(args.observedAt) === Number(expected.observedAt) &&
        args.longMicros + args.shortMicros === 1_000_000n;
      if (!exact) fail('Settled event fields do not match the stored expectation; unresolved — inspect manually');
      recordActionConfirmed(
        db,
        actionKey,
        JSON.stringify({
          indexE6: args.indexE6.toString(),
          observedAt: Number(args.observedAt),
          evidenceHash: args.evidenceHash,
          longMicros: args.longMicros.toString(),
          shortMicros: args.shortMicros.toString(),
        })
      );
      console.log(JSON.stringify({ actionKey, outcome: 'confirmed' }));
      return;
    }
    if (action.kind === 'redeem' && decoded.eventName === 'Redeemed') {
      const args = decoded.args as { account: string; side: number; units: bigint; payoutMicros: bigint };
      const exact =
        args.account.toLowerCase() === String(expected.account).toLowerCase() &&
        args.side === Number(expected.side) &&
        args.units.toString() === String(expected.units) &&
        args.payoutMicros.toString() === String(expected.payoutMicros);
      if (!exact) fail('Redeemed event fields do not match the stored expectation; unresolved — inspect manually');
      recordActionConfirmed(
        db,
        actionKey,
        JSON.stringify({
          account: args.account,
          side: args.side,
          units: args.units.toString(),
          payoutMicros: args.payoutMicros.toString(),
        })
      );
      console.log(JSON.stringify({ actionKey, outcome: 'confirmed' }));
      return;
    }
  }
  fail('receipt success but expected event missing; unresolved — inspect manually');
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case 'hedge':
      if (args.length !== 3) fail('usage: market hedge <seriesId> <jobId> <quotes.json>');
      return cmdHedge(args[0], args[1], args[2]);
    case 'approve':
    case 'deny':
      if (args.length !== 1) fail(`usage: market ${command} <jobId>`);
      return cmdApproval(command, args[0]);
    case 'reconcile':
      if (args.length !== 1) fail('usage: market reconcile <jobId>');
      return cmdReconcile(args[0]);
    case 'settle':
      if (args.length !== 2) fail('usage: market settle <seriesId> <evidenceHash>');
      return cmdSettle(args[0], args[1]);
    case 'void':
      if (args.length !== 1) fail('usage: market void <seriesId>');
      return cmdVoid(args[0]);
    case 'redeem':
      if (args.length !== 1) fail('usage: market redeem <jobId>');
      return cmdRedeem(args[0]);
    case 'reconcile-action':
      if (args.length !== 1) fail('usage: market reconcile-action <actionKey>');
      return cmdReconcileAction(args[0]);
    default:
      fail('usage: market <hedge|approve|deny|reconcile|settle|void|redeem|reconcile-action> ...');
  }
}

main().catch((err) => {
  // Raw errors can embed signed transaction bytes or RPC payloads — never print them. HEDGENT_DEBUG=1 prints only
  // the error name, the first line of its message and the top stack frames (operator debugging on a private shell).
  if (process.env.HEDGENT_DEBUG === '1' && err instanceof Error) {
    console.error(`debug: ${err.name}: ${err.message.split('\n')[0].slice(0, 200)}\n${(err.stack ?? '').split('\n').slice(1, 5).join('\n')}`);
  }
  fail('unexpected internal error; inspect state manually before any retry');
});
