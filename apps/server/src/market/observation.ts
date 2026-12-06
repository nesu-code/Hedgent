/**
 * HedgentMarketV3 settlement quorum, off-chain half. Publishers only SIGN an
 * EIP-712 `Observation(address market,uint256 indexE6,uint64 observedAt,bytes32 evidenceHash)`
 * (domain "HedgentMarket" v3); they never pay gas. Anyone may relay the sorted
 * signatures to `settle`. Signatures are public data, not secrets, so they are
 * stored and served as-is; private keys are only ever read from the process env.
 */
import type { DatabaseSync } from 'node:sqlite';
import { encodeFunctionData, recoverTypedDataAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { latestAnchoredSnapshot, readManifest } from '../benchmark/store.js';
import { HEDGENT_MARKET_V3_ABI } from '../chain/market.js';
import { quoteDomain } from './quote.js';
import type { MarketRecord } from './store.js';

export const OBSERVATION_TYPES = {
  Observation: [
    { name: 'market', type: 'address' },
    { name: 'indexE6', type: 'uint256' },
    { name: 'observedAt', type: 'uint64' },
    { name: 'evidenceHash', type: 'bytes32' },
  ],
} as const;

export interface Observation {
  indexE6: bigint;
  observedAt: number;
  evidenceHash: Hex;
}

export interface CollectedSignature {
  signer: string;
  signature: Hex;
}

export const PUBLISHER_KEY_ENVS = ['PUBLISHER_PRIVATE_KEY', 'PUBLISHER2_PRIVATE_KEY', 'PUBLISHER3_PRIVATE_KEY'] as const;
const PRIVATE_KEY_RE = /^0x[0-9a-f]{64}$/;

/** The configured publisher keys, in env order. Missing slots are skipped; malformed keys throw (never echoing the value). */
export function publisherKeysFromEnv(env: NodeJS.ProcessEnv): Hex[] {
  const keys: Hex[] = [];
  for (const name of PUBLISHER_KEY_ENVS) {
    const raw = env[name]?.trim();
    if (!raw) continue;
    if (!PRIVATE_KEY_RE.test(raw)) throw new Error(`${name} must be raw lowercase 0x + 64 hex`);
    keys.push(raw as Hex);
  }
  return keys;
}

export const addressOfKey = (key: Hex): string => privateKeyToAccount(key).address.toLowerCase();

export async function signObservation(key: Hex, market: Address, obs: Observation): Promise<CollectedSignature> {
  const account = privateKeyToAccount(key);
  const signature = await account.signTypedData({
    domain: quoteDomain(market, 3),
    types: OBSERVATION_TYPES,
    primaryType: 'Observation',
    message: { market, indexE6: obs.indexE6, observedAt: BigInt(obs.observedAt), evidenceHash: obs.evidenceHash },
  });
  return { signer: account.address.toLowerCase(), signature };
}

export async function recoverObservationSigner(market: Address, obs: Observation, signature: Hex): Promise<string | null> {
  try {
    const signer = await recoverTypedDataAddress({
      domain: quoteDomain(market, 3),
      types: OBSERVATION_TYPES,
      primaryType: 'Observation',
      message: { market, indexE6: obs.indexE6, observedAt: BigInt(obs.observedAt), evidenceHash: obs.evidenceHash },
      signature,
    });
    return signer.toLowerCase();
  } catch {
    return null;
  }
}

/** Contract order: signer address strictly ascending (equal-width lowercase hex sorts like the uint160). */
export function sortBySigner<T extends { signer: string }>(sigs: readonly T[]): T[] {
  return [...sigs].sort((a, b) => (a.signer.toLowerCase() < b.signer.toLowerCase() ? -1 : a.signer.toLowerCase() > b.signer.toLowerCase() ? 1 : 0));
}

/**
 * Keep only signatures that really recover to a distinct allowed publisher
 * over exactly this observation, sorted for the contract.
 */
export async function verifiedSorted(
  market: Address,
  obs: Observation,
  publishers: readonly string[],
  sigs: readonly CollectedSignature[],
): Promise<CollectedSignature[]> {
  const allowed = new Set(publishers.map((p) => p.toLowerCase()));
  const seen = new Set<string>();
  const good: CollectedSignature[] = [];
  for (const s of sigs) {
    const signer = await recoverObservationSigner(market, obs, s.signature);
    if (!signer || !allowed.has(signer) || seen.has(signer)) continue;
    seen.add(signer);
    good.push({ signer, signature: s.signature });
  }
  return sortBySigner(good);
}

/**
 * Sign with every local publisher key that is a member of the market's quorum,
 * until `threshold` distinct publishers have signed. Returns the sorted signatures.
 */
export async function collectSignatures(
  market: Address,
  obs: Observation,
  publishers: readonly string[],
  threshold: number,
  keys: readonly Hex[],
  existing: readonly CollectedSignature[] = [],
): Promise<CollectedSignature[]> {
  const have = await verifiedSorted(market, obs, publishers, existing);
  const signed = new Set(have.map((s) => s.signer));
  const allowed = new Set(publishers.map((p) => p.toLowerCase()));
  for (const key of keys) {
    if (signed.size >= threshold) break;
    const who = addressOfKey(key);
    if (!allowed.has(who) || signed.has(who)) continue;
    have.push(await signObservation(key, market, obs));
    signed.add(who);
  }
  return sortBySigner(have);
}

export function encodeSettle(obs: Observation, sigs: readonly CollectedSignature[]): Hex {
  return encodeFunctionData({
    abi: HEDGENT_MARKET_V3_ABI,
    functionName: 'settle',
    args: [obs.indexE6, BigInt(obs.observedAt), obs.evidenceHash, sigs.map((s) => s.signature)],
  });
}

export const encodeVoid = (): Hex => encodeFunctionData({ abi: HEDGENT_MARKET_V3_ABI, functionName: 'voidMarket' });

export function initSettlementStore(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settlement_signatures (
      market TEXT NOT NULL,
      evidence_hash TEXT NOT NULL,
      signer TEXT NOT NULL,
      signature TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (market, evidence_hash, signer)
    ) STRICT;
  `);
}

export function saveSignatures(db: DatabaseSync, market: string, evidenceHash: string, sigs: readonly CollectedSignature[], now: number): void {
  const stmt = db.prepare('INSERT OR IGNORE INTO settlement_signatures (market, evidence_hash, signer, signature, created_at) VALUES (?, ?, ?, ?, ?)');
  for (const s of sigs) stmt.run(market.toLowerCase(), evidenceHash.toLowerCase(), s.signer.toLowerCase(), s.signature, now);
}

export function listSignatures(db: DatabaseSync, market: string, evidenceHash: string): CollectedSignature[] {
  const rows = db.prepare('SELECT signer, signature FROM settlement_signatures WHERE market = ? AND evidence_hash = ?')
    .all(market.toLowerCase(), evidenceHash.toLowerCase()) as { signer: string; signature: string }[];
  return sortBySigner(rows.map((r) => ({ signer: r.signer, signature: r.signature as Hex })));
}

/**
 * The anchored snapshot a v3 market can settle on: HCS-anchored, observed inside
 * [expiry, expiry + observationWindow]. Null until the keeper has published one.
 */
export function settlementObservation(db: DatabaseSync, m: MarketRecord): (Observation & { seriesId: string }) | null {
  const manifest = readManifest(db, m.seriesId);
  const latest = latestAnchoredSnapshot(db, m.seriesId);
  if (!manifest || !latest) return null;
  if (!(latest.observedAt >= m.expiry && latest.observedAt <= m.expiry + manifest.observationWindowSeconds)) return null;
  return { seriesId: m.seriesId, indexE6: BigInt(latest.indexE6), observedAt: latest.observedAt, evidenceHash: latest.evidenceHash as Hex };
}
