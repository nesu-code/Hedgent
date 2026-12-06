/** Turns hedge runs from the proof API into plain-language timeline events. Pure functions, no fetching. */
import type { HedgeRun, Market, Proof } from './api';
import { marketTicker } from './market';

export type Tone = 'ok' | 'warn' | 'bad' | 'idle';

/** One small proof chip: a glyph, a one-word label, and a link to Hedera when there is one. */
export interface Chip {
  key: 'paid' | 'hedera' | 'safety' | 'order';
  tone: Tone;
  glyph: string;
  word: string;
  title: string;
  href: string | null;
}

export interface TimelineEvent {
  id: string;
  seriesId: string;
  at: number | null;
  label: string;
  tone: Tone;
  market: string;
  reason: string | null;
  chips: Chip[];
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

function headline(run: HedgeRun): { label: string; tone: Tone } {
  const side = run.decision?.side;
  const dir = side === 'LONG' ? 'Up' : 'Down';
  switch (run.approval?.status) {
    case 'pending': return { label: 'Waiting for a person', tone: 'warn' };
    case 'denied': return { label: 'Denied', tone: 'bad' };
    case 'approved': return run.fill ? { label: `Bought ${dir}`, tone: 'ok' } : { label: 'Approved', tone: 'warn' };
  }
  if (run.fill) return { label: `Bought ${dir}`, tone: 'ok' };
  if (run.state === 'HOLD' || side === 'HOLD') return { label: 'HOLD', tone: 'idle' };
  if (run.state === 'REVERTED') return { label: 'Failed', tone: 'bad' };
  if (run.state === 'SUBMITTED') return { label: 'Sending', tone: 'warn' };
  if (run.state === 'DECIDING') return { label: 'Deciding', tone: 'warn' };
  if (run.guardReason && run.decision) return { label: 'Blocked', tone: 'bad' };
  return { label: 'Stopped', tone: 'bad' };
}

function chipsFor(run: HedgeRun): Chip[] {
  const data = run.dataPurchase;
  const model = run.payment;
  const d = run.decision;
  const approval = run.approval;
  const hold = run.state === 'HOLD' || d?.side === 'HOLD';
  const paid = !!(data || model);
  const paidAmount = [data && `${usd(data.debitedMicros)} for price data`, model && `${usd(model.debitedMicros)} for the AI model`].filter(Boolean).join(' and ');
  const blocked = !!run.guardReason && !approval && !!d;

  const order: Pick<Chip, 'tone' | 'word' | 'title' | 'href'> = run.fill
    ? { tone: 'ok', word: `Filled ${usd(run.fill.totalMicros)}`, title: `Order filled: ${run.fill.units ?? '?'} claims`, href: run.fill.hashscanUrl ?? null }
    : approval?.status === 'pending' ? { tone: 'warn', word: 'Waiting', title: 'Order above the limit: waiting for a person to approve', href: null }
    : approval?.status === 'denied' ? { tone: 'bad', word: 'Denied', title: 'A person denied the order. Nothing was bought', href: null }
    : run.submission ? { tone: run.state === 'REVERTED' ? 'bad' : 'warn', word: run.state === 'REVERTED' ? 'Rejected' : 'Sent', title: run.state === 'REVERTED' ? 'Hedera rejected the order. Nothing was bought' : 'Order sent, waiting for Hedera to confirm', href: run.submission.hashscanUrl ?? null }
    : { tone: 'idle', word: 'No order', title: hold ? 'The agent chose to wait. No money moved' : 'No order was placed', href: null };

  return [
    { key: 'paid', tone: paid ? 'ok' : 'idle', glyph: '$', word: paid ? 'Paid' : 'Unpaid', title: paid ? `Paid ${paidAmount}` : 'No payment on record', href: data?.hashscanUrl ?? model?.hashscanUrl ?? null },
    { key: 'hedera', tone: d?.hcsTopicId ? 'ok' : 'bad', glyph: '#', word: d?.hcsTopicId ? `On Hedera #${d.hcsSequence ?? '?'}` : 'Not on Hedera', title: d?.hcsTopicId ? 'Decision written to Hedera before the agent acted' : 'No decision written to Hedera', href: d?.hcsTopicUrl ?? null },
    { key: 'safety', tone: blocked ? 'bad' : d && !hold ? 'ok' : 'idle', glyph: '✓', word: blocked ? 'Blocked' : d && !hold ? 'Checked' : 'Skipped', title: blocked ? `Safety rule blocked it: ${plainSides(run.guardReason ?? '')}` : d && !hold ? 'Safety rules passed' : 'No order, so no safety check was needed', href: null },
    { key: 'order', glyph: '→', ...order },
  ];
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
        chips: chipsFor(run),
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
