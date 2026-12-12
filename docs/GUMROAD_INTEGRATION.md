# Gumroad Integration

## Planned flow

1. Open a configured monthly/yearly product.
2. User enters license key.
3. Worker calls `POST https://api.gumroad.com/v2/licenses/verify` using server configuration.
4. Validate product identity plus refund, chargeback, dispute, recurrence and subscription lifecycle fields.
5. Encrypt recoverable license keys server-side; store only a safe fingerprint for lookup.
6. Activate an entitlement only after verification; never accept a client-provided product ID as proof.

## Status

No license activation or reconciliation endpoint currently exists. Gumroad API recurrence semantics and exact field behavior must be validated against current official docs and test fixtures before entitlement logic is enabled.
