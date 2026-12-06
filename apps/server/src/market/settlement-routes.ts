/**
 * GET /v1/settlement/:address: everything an outsider needs to relay a v3
 * market's settlement (or void it) with their own account. Read-only, no keys,
 * no chain calls. Signatures are public data; they are re-verified here before
 * being shown, so the response never carries a signature that would revert.
 */
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import type { Address } from 'viem';
import { readAction } from '../agent/store.js';
import { EVM_ADDRESS_RE } from '../lib/guards.js';
import { encodeSettle, encodeVoid, listSignatures, settlementObservation, verifiedSorted } from './observation.js';
import { readMarket } from './store.js';

export type SettlementPhase = 'open' | 'awaiting_observation' | 'collecting_signatures' | 'ready' | 'settled' | 'voidable';

export function registerSettlementRoutes(app: Hono, db: DatabaseSync, clock: () => number = () => Math.floor(Date.now() / 1000)): void {
  app.get('/v1/settlement/:address', async (c) => {
    const address = c.req.param('address');
    if (!EVM_ADDRESS_RE.test(address)) return c.json({ error: 'invalid_market_address' }, 400);
    const market = readMarket(db, address);
    if (!market) return c.json({ error: 'market_not_found' }, 404);
    if (market.version !== 3 || !market.publishers || !market.threshold) return c.json({ error: 'settlement_requires_v3_market' }, 409);

    const now = clock();
    const settled = readAction(db, `settle:${market.seriesId}`)?.state === 'CONFIRMED';
    const voided = readAction(db, `void:${market.seriesId}`)?.state === 'CONFIRMED';
    const obs = now >= market.expiry ? settlementObservation(db, market) : null;
    const signatures = obs
      ? await verifiedSorted(market.address as Address, obs, market.publishers, listSignatures(db, market.address, obs.evidenceHash))
      : [];
    const ready = !!obs && signatures.length >= market.threshold && now <= market.settlementDeadline && !settled && !voided;
    const voidable = now > market.settlementDeadline && !settled && !voided;

    let phase: SettlementPhase = 'open';
    if (settled || voided) phase = 'settled';
    else if (voidable) phase = 'voidable';
    else if (now >= market.expiry) phase = !obs ? 'awaiting_observation' : ready ? 'ready' : 'collecting_signatures';

    return c.json({
      market: market.address,
      seriesId: market.seriesId,
      version: 3,
      phase,
      expiry: market.expiry,
      settlementDeadline: market.settlementDeadline,
      threshold: market.threshold,
      publishers: market.publishers,
      observation: obs && { indexE6: obs.indexE6.toString(), observedAt: obs.observedAt, evidenceHash: obs.evidenceHash },
      // Sorted by signer address ascending, exactly the order `settle` requires.
      signatures,
      collected: signatures.length,
      ready,
      // Anyone may send this from any account; it only pays gas. Send exactly `threshold` signatures or more.
      settle: ready && obs
        ? {
          to: market.address,
          function: 'settle(uint256 indexE6,uint64 observedAt,bytes32 evidenceHash,bytes[] signatures)',
          args: { indexE6: obs.indexE6.toString(), observedAt: obs.observedAt, evidenceHash: obs.evidenceHash, signatures: signatures.map((s) => s.signature) },
          calldata: encodeSettle(obs, signatures),
        }
        : null,
      // After the settlement deadline with no settlement, anyone may void: every claim redeems at $0.50.
      void: { available: voidable, to: market.address, function: 'voidMarket()', calldata: encodeVoid() },
    });
  });
}
