/** Read-only agent identity endpoint. Serves stored registrations only. */
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { topicLink, txLink } from '../chain/explorer.js';
import { listAgents } from './identity-store.js';

export function registerAgentRoutes(app: Hono, db: DatabaseSync): void {
  app.get('/v1/agents', (c) =>
    c.json({
      idFormat: 'hcs-14-style-unverified',
      agents: listAgents(db).map((a) => ({
        identity: { uaid: a.registration.uaid, role: a.registration.role, name: a.registration.name, nativeId: a.registration.nativeId },
        capabilities: {
          description: a.registration.description,
          market: a.registration.market,
          guardrails: a.registration.guardrails,
          decisionTopicId: a.registration.anchorTopicId,
          decisionTopicUrl: topicLink(a.registration.anchorTopicId),
        },
        registrationSha256: a.registrationSha256,
        state: a.state,
        anchor: a.anchor && {
          ...a.anchor,
          hashscanTopicUrl: topicLink(a.anchor.topicId),
          hashscanTxUrl: txLink(a.anchor.transactionId),
        },
      })),
    })
  );
}
