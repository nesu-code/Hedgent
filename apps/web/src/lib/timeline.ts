/** Turns hedge runs from the proof API into plain-language timeline events. Pure functions, no fetching. */
import type { HedgeRun, Market, Proof } from './api';
import { marketTicker } from './market';

export type Tone = 'ok' | 'warn' | 'bad' | 'idle';

export interface Check {
  key: string;
  tone: Tone;
  text: string;
  proves: string;
  links: { label: string; href: string }[];
}

export interface TimelineEvent {
  id: string;
  seriesId: string;
  at: number | null;
  label: string;
  tone: Tone;
  market: string;
  reason: string | null;
  checks: Check[];
}

/** Display-only: the stored decision text keeps LONG/SHORT. */
export const plainSides = (text: string): string => text.replace(/\bLONG\b/g, 'Up').replace(/\bSHORT\b/g, 'Down');

/** "$0.51", "$0.01", "$0.0042": at least cents, more digits only for very small amounts. */
export function usd(micros: string | number | bigint | null | undefined): string {
  const n = Number(micros ?? 0) / 1e6;
  if (n === 0) return '$0';
  return `$${n >= 0.01 ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : n.toFixed(4)}`;
}

export function whenText(at: number | null): string {
  if (at === null) return 'Time not recorded';
  const text = new Date(at * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' });
  return `${text} UTC`;
}

export function plainMarket(seriesId: string, market: Market | undefined): string {
  const kind = market?.underlying?.kind;
  if (!market || !kind) return seriesId;
  if (kind === 'gpu') return 'H100 rental price';
  if (kind === 'ai-cost-blend') return 'AI cost index';
  if (kind === 'polymarket') return 'Polymarket odds';
  if (kind === 'usd-idr') return 'USD to rupiah rate';
  return `${marketTicker(market)} price`;
}

function runTime(run: HedgeRun): number | null {
  const raw = run.dataPurchase?.consensusTimestamp ?? run.payment?.consensusTimestamp;
  const n = raw ? Math.floor(Number(raw)) : NaN;
  return Number.isFinite(n) ? n : null;
}

const link = (label: string, href: string | null | undefined) => (href ? [{ label, href }] : []);

function headline(run: HedgeRun): { label: string; tone: Tone } {
  const side = run.decision?.side;
  const dir = side === 'LONG' ? 'Up' : 'Down';
  switch (run.approval?.status) {
    case 'pending': return { label: 'Waiting for a human', tone: 'warn' };
    case 'denied': return { label: 'A person said no', tone: 'bad' };
    case 'approved': return run.fill ? { label: `Bought ${dir}`, tone: 'ok' } : { label: 'Approved, filling next', tone: 'warn' };
  }
  if (run.fill) return { label: `Bought ${dir}`, tone: 'ok' };
  if (run.state === 'HOLD' || side === 'HOLD') return { label: 'HOLD', tone: 'idle' };
  if (run.state === 'REVERTED') return { label: 'Order failed', tone: 'bad' };
  if (run.state === 'SUBMITTED') return { label: 'Order sent', tone: 'warn' };
  if (run.state === 'DECIDING') return { label: 'Deciding', tone: 'warn' };
  if (run.guardReason && run.decision) return { label: 'Blocked by a safety rule', tone: 'bad' };
  return { label: 'Stopped', tone: 'bad' };
}

function checksFor(run: HedgeRun): Check[] {
  const checks: Check[] = [];
  const data = run.dataPurchase;
  const model = run.payment;
  const paidParts = [data && `${usd(data.debitedMicros)} for price data`, model && `${usd(model.debitedMicros)} for the AI model`].filter(Boolean);
  checks.push({
    key: 'paid',
    tone: paidParts.length ? 'ok' : 'idle',
    text: paidParts.length ? `Paid ${paidParts.join(' and ')}` : 'No payment on record',
    proves: 'The agent pays small amounts of test USDC over x402 for what it uses. Each link is that payment on Hedera, so you can check the amount.',
    links: [...link('data payment', data?.hashscanUrl), ...link('model payment', model?.hashscanUrl)],
  });

  const d = run.decision;
  checks.push({
    key: 'decision',
    tone: d?.hcsTopicId ? 'ok' : 'bad',
    text: d?.hcsTopicId ? `Decision written to Hedera (message #${d.hcsSequence ?? '?'})` : 'No decision written to Hedera',
    proves: 'The decision is posted to a public Hedera topic before the agent acts. Nobody can change it afterwards, so the reason you read here is the one it had at the time.',
    links: link('Hedera message', d?.hcsTopicUrl),
  });

  const approval = run.approval;
  if (run.state === 'HOLD' || d?.side === 'HOLD') {
    checks.push({ key: 'order', tone: 'idle', text: 'No order: the agent chose to wait', proves: 'Waiting is a decision too. It is recorded on Hedera like any other, and no money moves.', links: [] });
    return checks;
  }

  if (!d) {
    checks.push({ key: 'stopped', tone: 'bad', text: `Stopped before an order${run.guardReason ? `: ${plainSides(run.guardReason)}` : ''}`, proves: 'The run ended without a decision, so nothing was bought.', links: [] });
    return checks;
  }
  const blocked = !!run.guardReason && !approval;
  checks.push({
    key: 'guard',
    tone: blocked ? 'bad' : 'ok',
    text: blocked ? `Safety rule blocked it: ${plainSides(run.guardReason ?? '')}` : 'Safety rules passed',
    proves: 'Fixed rules check the size, the price and the budget before any order. If one fails, nothing is bought.',
    links: [],
  });
  if (blocked) return checks;

  if (approval) {
    const amount = approval.totalMicros ? ` (${usd(approval.totalMicros)})` : '';
    checks.push({
      key: 'approval',
      tone: approval.status === 'denied' ? 'bad' : approval.status === 'pending' ? 'warn' : 'ok',
      text: approval.status === 'pending' ? `Order above the limit${amount}: waiting for a person to approve`
        : approval.status === 'denied' ? 'Order above the limit: a person denied it, nothing was bought'
        : `Order above the limit${amount}: approved by a person`,
      proves: 'Large orders are parked until a person approves them. The agent cannot spend above the limit on its own.',
      links: [],
    });
    if (approval.status === 'denied' || approval.status === 'pending') return checks;
  }

  if (run.fill) {
    checks.push({
      key: 'fill',
      tone: 'ok',
      text: `${approval ? 'Then filled' : 'Order filled'}: ${run.fill.units ?? '?'} claims for ${usd(run.fill.totalMicros)}`,
      proves: 'The order is a real Hedera transaction. The link shows the buyer, the amount and the time.',
      links: link('Hedera transaction', run.fill.hashscanUrl),
    });
  } else if (run.submission) {
    checks.push({
      key: 'fill',
      tone: run.state === 'REVERTED' ? 'bad' : 'warn',
      text: run.state === 'REVERTED' ? 'Order sent, but Hedera rejected it. Nothing was bought' : 'Order sent, waiting for Hedera to confirm',
      proves: 'The order was sent to Hedera. The link shows what the network did with it.',
      links: link('Hedera transaction', run.submission.hashscanUrl),
    });
  } else {
    checks.push({ key: 'fill', tone: 'idle', text: 'No order placed', proves: 'The run ended before an order was sent.', links: [] });
  }
  return checks;
}

export function buildEvents(proofs: Proof[], markets: Market[]): TimelineEvent[] {
  const bySeries = new Map(markets.map((m) => [m.seriesId, m]));
  const events: TimelineEvent[] = [];
  proofs.forEach((proof) => {
    proof.hedgeRuns.forEach((run) => {
      const { label, tone } = headline(run);
      events.push({
        id: run.jobId,
        seriesId: proof.seriesId,
        at: runTime(run),
        label,
        tone,
        market: plainMarket(proof.seriesId, bySeries.get(proof.seriesId)),
        reason: run.decision?.reason ? plainSides(run.decision.reason) : run.guardReason ? plainSides(run.guardReason) : null,
        checks: checksFor(run),
      });
    });
  });
  // API order is oldest first; reversing first keeps newest first for runs without a timestamp.
  return events.reverse().sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

export interface Totals {
  decisions: number;
  fills: number;
  dataPurchases: number;
  dataMicros: bigint;
  anchored: number;
  topicUrl: string | null;
}

export function totalsOf(proofs: Proof[]): Totals {
  const t: Totals = { decisions: 0, fills: 0, dataPurchases: 0, dataMicros: 0n, anchored: 0, topicUrl: null };
  for (const proof of proofs) {
    for (const run of proof.hedgeRuns) {
      if (run.decision) t.decisions += 1;
      if (run.fill) t.fills += 1;
      if (run.dataPurchase) { t.dataPurchases += 1; t.dataMicros += BigInt(run.dataPurchase.debitedMicros); }
      if (run.decision?.hcsTopicId) { t.anchored += 1; t.topicUrl ??= run.decision.hcsTopicUrl; }
    }
    t.topicUrl ??= proof.index.hcsTopicUrl;
  }
  return t;
}
