/**
 * Resumable ledger for the hedger's HCS-10 agent. One row per Hedera account.
 * Each step (topics, registry) is written as soon as it lands, so a
 * rerun resumes after the last completed step and never re-creates anything.
 */
import type { DatabaseSync } from 'node:sqlite';

export interface Hcs10Record {
  accountId: string;
  inboundTopicId: string | null;
  outboundTopicId: string | null;
  uaid: string | null;
  /** Registry Broker UAID (resolve at <broker>/resolve/<uaid>), set once registered. */
  registryRef: string | null;
}

const COLUMNS = {
  inboundTopicId: 'inbound_topic_id',
  outboundTopicId: 'outbound_topic_id',
  uaid: 'uaid',
  registryRef: 'registry_ref',
} as const;

export function initHcs10Store(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_hcs10 (
      account_id TEXT PRIMARY KEY,
      inbound_topic_id TEXT,
      outbound_topic_id TEXT,
      uaid TEXT,
      registry_ref TEXT
    ) STRICT
  `);
}

export function getHcs10(db: DatabaseSync, accountId: string): Hcs10Record | null {
  const r = db.prepare('SELECT * FROM agent_hcs10 WHERE account_id = ?').get(accountId) as Record<string, string | null> | undefined;
  if (!r) return null;
  return {
    accountId: r.account_id as string,
    inboundTopicId: r.inbound_topic_id ?? null,
    outboundTopicId: r.outbound_topic_id ?? null,
    uaid: r.uaid ?? null,
    registryRef: r.registry_ref ?? null,
  };
}

/** Record one completed step. A column that is already set is never overwritten. */
export function saveHcs10Step(db: DatabaseSync, accountId: string, step: Partial<Omit<Hcs10Record, 'accountId'>>): void {
  db.prepare('INSERT INTO agent_hcs10 (account_id) VALUES (?) ON CONFLICT DO NOTHING').run(accountId);
  for (const [key, value] of Object.entries(step) as [keyof typeof COLUMNS, string][]) {
    db.prepare(`UPDATE agent_hcs10 SET ${COLUMNS[key]} = ? WHERE account_id = ? AND ${COLUMNS[key]} IS NULL`).run(value, accountId);
  }
}

export function listHcs10(db: DatabaseSync): Hcs10Record[] {
  const rows = db.prepare('SELECT account_id FROM agent_hcs10 ORDER BY account_id').all() as { account_id: string }[];
  return rows.map((r) => getHcs10(db, r.account_id) as Hcs10Record);
}

/** HCS-14 `uid` of a completed HCS-10 agent: `<inboundTopicId>@<accountId>`. */
export function hcs10Uid(rec: Hcs10Record | null): string | undefined {
  return rec?.inboundTopicId ? `${rec.inboundTopicId}@${rec.accountId}` : undefined;
}
