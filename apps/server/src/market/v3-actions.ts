/**
 * HedgentMarketV3 settle and void, with the chain behind an injectable seam so
 * the reserve -> simulate -> persist -> broadcast order is testable offline.
 * The relayer account only pays gas: authority is the publisher quorum's
 * signatures (settle) or the passed deadline (void). Nothing here signs or
 * logs more than public data.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Address, Hex } from 'viem';
import { readSnapshot, readManifest } from '../benchmark/store.js';
import { reserveAction, recordActionSubmission } from '../agent/store.js';
import { assertMarketMatchesManifest, type OnchainMarketConfig } from '../chain/market.js';
import {
  collectSignatures, encodeSettle, encodeVoid, listSignatures, saveSignatures,
  type CollectedSignature, type Observation,
} from './observation.js';
import type { MarketRecord } from './store.js';

export interface V3Chain {
  config(): Promise<OnchainMarketConfig>;
  now(): Promise<number>;
  /** Throws when the call would revert. */
  simulate(data: Hex): Promise<void>;
  /** Persist the hash first, then broadcast; returns the tx hash. */
  send(data: Hex, persist: (txHash: string, nonce: number) => void): Promise<string>;
}

export class V3ActionError extends Error {}

export interface SettleResult {
  actionKey: string;
  txHash: string;
  observation: Observation;
  signers: string[];
}

export async function settleV3(
  db: DatabaseSync,
  market: MarketRecord,
  evidenceHash: string,
  publisherKeys: readonly Hex[],
  chain: V3Chain,
  now: () => number = () => Math.floor(Date.now() / 1000),
): Promise<SettleResult> {
  const marketAddress = market.address as Address;
  const seriesId = market.seriesId;
  const snapshot = readSnapshot(db, evidenceHash as Hex);
  if (!snapshot) throw new V3ActionError('no stored benchmark snapshot for this evidence hash');
  if (snapshot.seriesId !== seriesId) throw new V3ActionError('snapshot series mismatch');
  if (!snapshot.anchor) throw new V3ActionError('snapshot is not HCS-anchored; refusing to settle on it');
  const manifest = readManifest(db, seriesId);
  if (!manifest) throw new V3ActionError('no frozen manifest for series');

  const config = await chain.config();
  assertMarketMatchesManifest(config, manifest);
  if (config.settled) throw new V3ActionError('market already settled');
  if (!config.publishers || !config.threshold) throw new V3ActionError('on-chain market has no publisher quorum');
  const frozen = manifest.quorum;
  if (frozen) {
    const onchain = config.publishers.map((p) => p.toLowerCase()).sort().join(',');
    if (frozen.threshold !== config.threshold || frozen.publishers.slice().sort().join(',') !== onchain) {
      throw new V3ActionError('on-chain quorum does not match the frozen manifest');
    }
  }

  const expiry = Number(config.expiry);
  const chainTime = await chain.now();
  if (!(expiry <= snapshot.observedAt && snapshot.observedAt <= expiry + manifest.observationWindowSeconds)) {
    throw new V3ActionError('observation timestamp outside the valid settlement window');
  }
  if (snapshot.observedAt > chainTime) throw new V3ActionError('observation timestamp is in the future on-chain');
  if (chainTime < expiry) throw new V3ActionError('market not yet expired');
  if (chainTime > Number(config.settlementDeadline)) throw new V3ActionError('settlement deadline passed; the market can only be voided');

  const obs: Observation = { indexE6: BigInt(snapshot.indexE6), observedAt: snapshot.observedAt, evidenceHash: snapshot.evidenceHash as Hex };
  const sigs: CollectedSignature[] = await collectSignatures(
    marketAddress, obs, config.publishers, config.threshold, publisherKeys, listSignatures(db, market.address, evidenceHash),
  );
  saveSignatures(db, market.address, evidenceHash, sigs, now());
  if (sigs.length < config.threshold) {
    throw new V3ActionError(`quorum not reached: ${sigs.length} of ${config.threshold} signatures`);
  }
  // Exactly the threshold, lowest signer addresses first: already sorted, so duplicates are impossible.
  const chosen = sigs.slice(0, config.threshold);
  const data = encodeSettle(obs, chosen);
  try {
    await chain.simulate(data);
  } catch {
    throw new V3ActionError('settle simulation failed; nothing reserved or broadcast');
  }

  const expectedJson = JSON.stringify({
    kind: 'settle',
    market: market.address.toLowerCase(),
    evidenceHash: snapshot.evidenceHash,
    indexE6: snapshot.indexE6,
    observedAt: snapshot.observedAt,
  });
  const actionKey = `settle:${seriesId}`;
  if (!reserveAction(db, actionKey, 'settle', expectedJson)) {
    throw new V3ActionError('settle action already reserved or another market action active; use reconcile-action');
  }
  const txHash = await chain.send(data, (hash, nonce) => recordActionSubmission(db, actionKey, hash, nonce));
  return { actionKey, txHash, observation: obs, signers: chosen.map((s) => s.signer) };
}

export interface VoidResult {
  actionKey: string;
  txHash: string;
}

/** Anyone may void once the settlement deadline has passed on-chain with no settlement. */
export async function voidV3(db: DatabaseSync, market: MarketRecord, chain: V3Chain): Promise<VoidResult> {
  const config = await chain.config();
  if (config.settled) throw new V3ActionError('market already settled');
  if (!config.claimsInitialized) throw new V3ActionError('market claims not initialized');
  const chainTime = await chain.now();
  if (chainTime <= Number(config.settlementDeadline)) throw new V3ActionError('settlement deadline has not passed yet');
  const data = encodeVoid();
  try {
    await chain.simulate(data);
  } catch {
    throw new V3ActionError('void simulation failed; nothing reserved or broadcast');
  }
  const expectedJson = JSON.stringify({ kind: 'void', market: market.address.toLowerCase() });
  // Stored as a 'settle' action under its own key so the schema and one-active-action rule are unchanged.
  const actionKey = `void:${market.seriesId}`;
  if (!reserveAction(db, actionKey, 'settle', expectedJson)) {
    throw new V3ActionError('void action already reserved or another market action active; use reconcile-action');
  }
  const txHash = await chain.send(data, (hash, nonce) => recordActionSubmission(db, actionKey, hash, nonce));
  return { actionKey, txHash };
}
