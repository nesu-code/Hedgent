/**
 * Registration ledger: at most one HCS publish per UAID, ever. A row is
 * reserved before publishing; if the process dies mid-publish the row stays
 * RESERVED and is never retried automatically (operator inspects the topic).
 */
import type { DatabaseSync } from 'node:sqlite';
import { inWriteTransaction } from '../state/db.js';
import type { TopicAnchor } from '../chain/hcs.js';
import { anchorMessage, registrationHash, type AgentRegistration } from './identity.js';

export function initIdentityStore(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_identities (
      uaid TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      registration_json TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('RESERVED','ANCHORED')),
      anchor_json TEXT
    ) STRICT
  `);
}

export type RegisterResult =
  | { status: 'registered'; anchor: TopicAnchor }
  | { status: 'already-registered'; anchor: TopicAnchor }
  | { status: 'ambiguous' };

export async function registerOnce(
  db: DatabaseSync,
  reg: AgentRegistration,
  publish: (message: unknown) => Promise<TopicAnchor>
): Promise<RegisterResult> {
  const won = inWriteTransaction(db, () => {
    const r = db
      .prepare(`INSERT INTO agent_identities (uaid, role, registration_json, state) VALUES (?, ?, ?, 'RESERVED') ON CONFLICT DO NOTHING`)
      .run(reg.uaid, reg.role, JSON.stringify(reg));
    return Number(r.changes) === 1;
  });
  if (!won) {
    const row = db.prepare('SELECT state, anchor_json FROM agent_identities WHERE uaid = ?').get(reg.uaid) as
      | { state: string; anchor_json: string | null }
      | undefined;
    if (row?.state === 'ANCHORED' && row.anchor_json) {
      return { status: 'already-registered', anchor: JSON.parse(row.anchor_json) as TopicAnchor };
    }
    return { status: 'ambiguous' };
  }
  // A publish failure leaves the row RESERVED on purpose: it may have landed.
  const anchor = await publish(anchorMessage(reg));
  db.prepare(`UPDATE agent_identities SET state = 'ANCHORED', anchor_json = ? WHERE uaid = ? AND state = 'RESERVED'`).run(
    JSON.stringify(anchor),
    reg.uaid
  );
  return { status: 'registered', anchor };
}

export interface StoredAgent {
  registration: AgentRegistration;
  registrationSha256: string;
  state: 'RESERVED' | 'ANCHORED';
  anchor: TopicAnchor | null;
}

export function listAgents(db: DatabaseSync): StoredAgent[] {
  const rows = db.prepare('SELECT registration_json, state, anchor_json FROM agent_identities ORDER BY role').all() as {
    registration_json: string;
    state: 'RESERVED' | 'ANCHORED';
    anchor_json: string | null;
  }[];
  return rows.map((r) => {
    const registration = JSON.parse(r.registration_json) as AgentRegistration;
    return {
      registration,
      registrationSha256: registrationHash(registration),
      state: r.state,
      anchor: r.anchor_json ? (JSON.parse(r.anchor_json) as TopicAnchor) : null,
    };
  });
}
