/** Response shapes of the read-only Hedgent API (apps/server). */
import { apiSend } from './demo';

export interface Manifest {
  seriesId: string;
  mode: string;
  modelSku: string;
  llmSource: string;
  gpuSku: string;
  gpuSource: string;
  inputTokens: number;
  outputTokens: number;
  baselineInputRateMicros: string;
  baselineOutputRateMicros: string;
  baselineGpuHourlyMicros: string;
  expiry: number;
  observationWindowSeconds: number;
  maxAgeSeconds: number;
  lowerE6: string;
  upperE6: string;
}

export interface IndexSnapshot {
  seriesId: string;
  mode: string;
  indexE6: string;
  observedAt: number;
  sourceObservedAt: number;
  evidenceHash: string;
  anchor: { topicId: string; sequence: string; transactionId: string };
  manifest: Manifest | null;
}

export interface Evidence {
  canonicalSnapshot: string;
  manifest: Manifest;
}

/** Parsed `canonicalSnapshot` — the exact bytes anchored on HCS. */
export interface CanonicalSnapshot {
  observation: { inputRateMicros: string; outputRateMicros: string; gpuHourlyMicros: string };
  sources: {
    llm: { url: string; sku: string; units: string };
    gpu: { url: string; sku: string; units: string };
  };
  weights: { inputTokens: number; outputTokens: number; llmPercent: number; gpuPercent: number };
  retrieval: string;
}

export interface IndexPoint {
  evidenceHash: string;
  observedAt: number;
  indexE6: string;
}

export interface IndexHistory {
  points: IndexPoint[];
}

export interface HedgeRun {
  jobId: string;
  state: string;
  guardReason: string | null;
  /** Present when a person had to approve (or denied) an order above the limit. */
  approval?: { status: 'pending' | 'approved' | 'denied'; units: string | null; totalMicros: string | null } | null;
  payment: {
    transactionId: string;
    hashscanUrl: string | null;
    debitedMicros: string;
    inputTokens: number | null;
    outputTokens: number | null;
    consensusTimestamp: string | null;
  } | null;
  /** Index snapshot the agent bought over x402 before deciding; absent on older runs. */
  dataPurchase?: {
    transactionId: string;
    hashscanUrl: string | null;
    debitedMicros: string;
    consensusTimestamp?: string | null;
    evidenceHash: string;
  } | null;
  decision: {
    side: string;
    reason: string;
    hcsTopicId: string | null;
    hcsSequence: string | null;
    hcsTopicUrl: string | null;
  } | null;
  fill: {
    transactionHash: string;
    hashscanUrl: string | null;
    units: string | null;
    totalMicros: string | null;
    gasFeeWeiDecimal: string | null;
    networkFeeTinybars: string | null;
  } | null;
  submission: { state: string; hashscanUrl: string | null } | null;
  redemption: {
    transactionHash: string | null;
    hashscanUrl: string | null;
    side: number | null;
    units: string | null;
    payoutMicros: string | null;
  } | null;
  billComparisonMicros: string | null;
  billComparisonMode: string | null;
}

export interface Proof {
  seriesId: string;
  mode: string;
  index: { hcsTopicUrl: string | null };
  hedgeRuns: HedgeRun[];
  settlement: { state: string; hashscanUrl: string | null } | null;
}

export interface BookEntry {
  transactionId: string;
  hashscanUrl: string | null;
  payerAccountId: string;
  payeeAccountId: string;
  amountMicros: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
}

export interface Books {
  sellerAccountId: string;
  scope: string;
  qualification: string;
  revenueMicros: string;
  expenseMicros: string;
  netMeasured?: { independentRevenueMicros: string; builderAccountsConfigured: boolean };
  revenue: BookEntry[];
  expenses: BookEntry[];
}

export type MarketStatus = 'open' | 'settling' | 'settled' | 'unsettled';

export type SpotKind = 'hbar-usd' | 'btc-usd' | 'eth-usd' | 'paxg-usd' | 'usdt-usd' | 'usdc-usd' | 'sauce-usd' | 'usd-idr' | 'polymarket';

/** The index translated back to one real price; null/absent for blends and older APIs. */
export interface PriceInfo {
  /** '$/GPU-hour', 'USD', 'IDR per USD' (rupiah, shown as Rp), or '% chance' for Polymarket odds (all values are then percent, 0-100). */
  unit: string;
  label: string;
  baseline: number;
  current: number | null;
  lower: number;
  upper: number;
  decimals: number;
}

export interface Market {
  address: `0x${string}`;
  /** HedgentMarket contract version; 2 = any account may quote, 3 adds a publisher quorum, void and a taker fee. Absent on older servers means 1. */
  version?: 1 | 2 | 3;
  /** v3 only: taker fee in basis points, paid on top of the quoted price. */
  feeBps?: number;
  /** v3 only: settlement needs `threshold` of these publisher signatures; anyone may relay them. */
  threshold?: number;
  publishers?: string[];
  /** v3 only: settled by voidMarket() after a missed deadline (every claim pays $0.50). */
  voided?: boolean;
  seriesId: string;
  longToken: `0x${string}`;
  shortToken: `0x${string}`;
  maker: string;
  expiry: number;
  settlementDeadline: number;
  lowerE6: string;
  upperE6: string;
  status: MarketStatus;
  hashscanUrl: string;
  index: { indexE6: string; observedAt: number; mode: string; evidenceHash: string } | null;
  fairMicros: { long: string; short: string } | null;
  payouts: { longMicros: string; shortMicros: string } | null;
  underlying: {
    kind: 'gpu' | 'ai-cost-blend';
    mode: string;
    llmPercent: number;
    gpuSku: string;
    gpuSource: string;
    modelSku: string;
    llmSource: string;
    baselineGpuHourlyMicros: string;
    price?: PriceInfo | null;
  } | {
    kind: SpotKind;
    label: string;
    /** Plain language: "Pays more if ...". */
    paysMoreIf: string;
    basisRisk: string;
    mode: string;
    priceSku: string;
    priceSource: string;
    priceUnits: string;
    baselinePriceMicros: string;
    price?: PriceInfo | null;
    /** Only on a binary-style market: index 100 is this strike, so the question is "above the strike?". */
    threshold?: { strikeMicros: string };
    /** Only on kind 'polymarket': the one Polymarket market the odds come from. */
    polymarket?: { slug: string; tokenId: string; outcome: string; title: string; endDate: number };
  } | null;
}

export type ClaimSide = 'LONG' | 'SHORT';

export interface RunwayDecision {
  side: 'LONG' | 'SHORT' | 'HOLD';
  reason: string;
  at: number;
  hcsUrl: string | null;
  txUrl: string | null;
}

/** A hypothetical price move. Always a simulation, never a realised result. */
export interface RunwayScenario {
  label: string;
  shiftPct: number;
  exposureChangeUsd: number;
  hedgePayoutUsd: number;
  netUsd: number;
}

export interface RunwayExposure {
  id: string;
  label: string;
  valueUsd: number;
  hurtsWhen: 'up' | 'down';
  hedgeRatioPct: number;
  kind: string;
  side: ClaimSide;
  market: { address: string; seriesId: string; status: string } | null;
  targetUnits: number;
  hedgedUnits: number;
  coveragePct: number;
  spentMicros: string;
  paidOutMicros: string | null;
  lastDecision: RunwayDecision | null;
  scenario: RunwayScenario | null;
}

export interface Runway {
  profile: { configured: boolean };
  exposures: RunwayExposure[];
  totals: { exposureUsd: number; hedgedPct: number; spentUsd: number; paidOutUsd: number | null };
}

export interface SignedQuote {
  side: ClaimSide;
  maxUnits: string;
  unitPriceMicros: string;
  validUntil: number;
  nonce: string;
  taker: `0x${string}`;
  /** v2 quotes only: the account that signed and will fill the order. */
  maker?: `0x${string}`;
  signature: `0x${string}`;
}

export interface QuoteResponse {
  market: string;
  quote: SignedQuote;
  /** Where the best price came from; absent on older servers. */
  source?: 'house' | 'book';
  maker?: string;
  fairMicros: string | null;
  spreadBps: string | null;
  /** Price paid to the maker. On v3 markets the taker also pays `feeMicros`, so the all-in cost is `totalWithFeeMicros`. */
  totalMicros: string;
  feeBps?: number;
  feeMicros?: string;
  totalWithFeeMicros?: string;
  indexE6: string | null;
}

export interface Positions {
  address: string;
  usdcMicros: string;
  positions: {
    market: string;
    seriesId: string;
    status: MarketStatus;
    longUnits: string;
    shortUnits: string;
    valueMicros: string | null;
    valueKind: 'redeemable' | 'mark';
  }[];
}

/** POST /v1/quotes; throws with the server's error code on failure. */
export async function requestQuote(body: { market: string; side: ClaimSide; units: number; taker: string }): Promise<QuoteResponse> {
  const res = await apiSend('/v1/quotes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const json = (await res.json()) as QuoteResponse & { error?: string; detail?: string };
  if (!res.ok) {
    const e = json as { error?: string; detail?: string; available?: string; maxUnits?: string };
    // Plain words for the two limits a larger order runs into.
    if (e.error === 'insufficient_maker_inventory') throw new Error(`The maker only has ${e.available ?? 'a few'} claims on this side right now. Try a smaller amount.`);
    if (e.error === 'units_over_cap') throw new Error(`One purchase is limited to ${e.maxUnits ?? 'a few'} claims. Buy again for more.`);
    throw new Error(e.detail ?? e.error ?? `quote failed (${res.status})`);
  }
  return json;
}

export interface Trade {
  timestamp: number;
  side: ClaimSide;
  units: string;
  unitPriceMicros: string;
  totalMicros: string;
  taker: string;
  maker?: string;
  txHash: string;
  hashscanUrl: string | null;
}
