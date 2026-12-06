/** Read-only agent identity endpoint. Serves stored registrations only. */
import type { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { topicLink, txLink } from '../chain/explorer.js';
import { listAgents } from './identity-store.js';
import { listHcs10 } from './hcs10-store.js';

const HOL_RESOLVE = 'https://hol.org/registry/api/v1/resolve/';

export function registerAgentRoutes(app: Hono, db: DatabaseSync): void {
  app.get('/v1/agents', (c) =>
    c.json({
      hcs10: listHcs10(db).map((h) => ({
        accountId: h.accountId,
        accountUrl: `https://hashscan.io/testnet/account/${h.accountId}`,
        inboundTopicId: h.inboundTopicId,
        inboundTopicUrl: topicLink(h.inboundTopicId),
        outboundTopicId: h.outboundTopicId,
        outboundTopicUrl: topicLink(h.outboundTopicId),
        uaid: h.uaid,
        registry: h.registryRef ? { name: 'hol-registry-broker', brokerUaid: h.registryRef, resolveUrl: HOL_RESOLVE + encodeURIComponent(h.registryRef) } : null,
      })),
      agents: listAgents(db).map((a) => ({
        identity: { uaid: a.registration.uaid, idFormat: a.registration.idFormat, role: a.registration.role, name: a.registration.name, nativeId: a.registration.nativeId },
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
