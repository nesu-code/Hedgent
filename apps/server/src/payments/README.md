# payments

`hedera-settlement.ts` — strict read-only confirmation that a Hedera x402 settlement payment reached consensus on testnet, verified against the fixed public Mirror Node. No signing, no settling, no state, no user-supplied URLs.

Scope: confirms a payment happened exactly as expected — nothing more. It does not prove fulfillment, x402 provenance of the request, or uniqueness against a job. The caller must bind the transaction ID against a trusted expected quote/job and deduplicate before using it for sizing decisions.
