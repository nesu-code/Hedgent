/** Response shapes of the read-only Hedgent API (apps/server). */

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
  payment: {
    transactionId: string;
    hashscanUrl: string | null;
    debitedMicros: string;
    inputTokens: number | null;
    outputTokens: number | null;
    consensusTimestamp: string | null;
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
  revenue: BookEntry[];
  expenses: BookEntry[];
}
