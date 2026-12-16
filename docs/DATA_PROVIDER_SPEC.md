# Data Provider Specification

## Contract

Every project stores its Builly documents through one provider-neutral contract. A document is:

```json
{
  "projectId": "prj_...",
  "collection": "site | pages | cms | inbox | assets | releases | runtime",
  "resourceId": "home",
  "revision": 1,
  "updatedAt": "2026-12-13T00:00:00.000Z",
  "payload": {}
}
```

Provider selection is **project-scoped and server-authoritative**. The browser never decides which backend handles a write and never holds a customer database credential after the request completes.

## Implemented providers

| Provider | Backend | Status |
| --- | --- | --- |
| `builly_cloud` | Builly-managed documents in central Supabase (`cloud_data_documents`) | Implemented. Plan-level quotas/provisioning automation remain out of scope. |
| `byo_supabase` | Customer Supabase project over HTTPS PostgREST | Implemented. Requires the namespaced `builly_project_documents` schema and a secret key. |
| `byo_cloudflare` | Customer Cloudflare Worker exposing the Builly connector contract | Implemented. D1 or an external database behind the worker. |
| `byo_connector` | Customer HTTPS connector backed by **SQLite or PostgreSQL only** | Implemented. Builly never opens a raw database socket. |
| `legacy_drive_sheets` | Existing Google Drive & Sheets data | Read-only compatibility source. Not writable and never a fallback. |

## Gateway API (Cloudflare Worker)

Connection management (requires an authenticated Supabase session and owner/admin project role):

- `GET /api/console/data-connections/providers` — capabilities
- `GET /api/console/data-connections?project_id=...` — redacted connection list
- `GET /api/console/data-connections/active?project_id=...` — active connection
- `POST /api/console/data-connections` — validate, test, encrypt secret and activate
- `POST /api/console/data-connections/:id/test` — re-test a connection
- `DELETE /api/console/data-connections/:id` — disconnect (never deletes project data)

Document operations (viewer/editor roles as appropriate):

- `GET /api/data/:projectId/documents?collection=...`
- `GET|PUT|DELETE /api/data/:projectId/documents/:collection/:resourceId`

`PUT` uses `If-Match: <revision>` (or `*`). A stale revision returns `409` with `conflict: true`; the gateway never overwrites a newer document silently.

## Security rules

- Central Supabase Auth only verifies the Builly user. It never authorizes access to a customer project.
- Secrets are AES-GCM encrypted with `TOKEN_ENCRYPTION_KEY` before storage and are never returned by any API or rendered into HTML.
- All owner-scoped data lives in Supabase: the `builly` schema mirrors the former D1 tables (organizations, projects, sites, resources, registry, credentials, sessions, journals) and `public` holds control-plane connections, encrypted credentials and managed documents. Cloudflare D1 is no longer used for owner data.
- `worker/src/services/supabaseDb.ts` presents a D1-shaped adapter backed by Supabase, so Worker SQL runs unchanged. It calls the service-role-only `public.builly_execute_sql` RPC, which rejects multi-statement input and non-SELECT/INSERT/UPDATE/DELETE statements.
- Endpoints must be public HTTPS on port 443, without embedded credentials, query strings or fragments. Private/literal IP ranges and `*.local`/`*.internal` hosts are rejected to prevent SSRF.
- Supabase BYO accepts only canonical `https://<project-ref>.supabase.co` origins.
- Exactly one provider is active per project. Connecting a new provider marks the previous one `disconnected`; legacy Drive/Sheets data stays untouched.
- A failed BYO request never falls back to Builly Cloud or to legacy data.
- `legacy_drive_sheets` is explicitly non-writable through this gateway.

## Files

- Worker gateway: `worker/src/services/dataProviders/`
- Worker routes: `worker/src/routes/dataProviders.ts`
- Supabase provider metadata: `supabase/migrations/20261214000000_data_provider_providers.sql`
- Supabase managed documents: `supabase/migrations/20261215000000_managed_project_documents.sql`
- Supabase runtime schema and SQL RPC: `supabase/migrations/20261216000000_builly_runtime_schema.sql`
- D1-shaped Supabase adapter: `worker/src/services/supabaseDb.ts`
- Future D1 reset (NOT APPLIED): `worker/migrations/0010_runtime_only_reset.sql` — drops all current D1 tables and recreates only non-owner runtime state after the Worker is fully migrated to Supabase.
- Supabase-backed repository: `worker/src/services/dataProviders/repositorySupabase.ts`
- Customer Supabase schema: `supabase/customer_schema/builly_project_documents.sql`
- Connector contract: `docs/guides/BYO_CONNECTOR.md`
- Frontend client/hook: `src/features/data-provider/`
- UI: `src/pages/DatabaseSetupPage.tsx`
- Builder site-document bridge: `src/features/data-provider/useProjectDataProvider.ts` used by `src/App.tsx`

When a replacement provider is active, the Builder loads the canonical `site/default` document from that provider and writes drafts back with `If-Match` revision checks. `localStorage` is a per-device cache only and is never used as a provider fallback. CMS, inbox, assets and publishing still use their current repositories until their use cases are migrated through the same adapter contract.

## Parity status

All four replacement providers implement the same `ProviderAdapter` interface and are exercised through the same gateway authorization, validation and revision checks. The legacy Google path remains the data source for existing websites until a verified migration tool is built; no destructive migration is performed by the provider gateway.
