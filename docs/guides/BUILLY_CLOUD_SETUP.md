# Builly Cloud Setup

## Status

The managed `builly_cloud` provider is implemented: project documents are stored in the central Supabase `public.cloud_data_documents` table through the same provider-neutral gateway and revision checks as BYO providers. Select it under **Database setup** for a project; no endpoint or customer credential is required. Provider connections, encrypted credentials and documents are all owner-scoped Supabase data; Cloudflare D1 is not used for them.

Provisioning automation, measured-quota enforcement, paid entitlement checks and the advertised THB 59 monthly / THB 649 yearly targets are **not** an available purchase guarantee today.

## Behavior

- One active provider per project; switching away marks the managed connection `disconnected` but does not delete data.
- Capacity and retention follow the Builly plan. Expiry must lead to read-only/export recovery, never silent deletion.
- BYO failure never falls back to the managed store (see `docs/DATA_PROVIDER_SPEC.md`).
