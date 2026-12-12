# Builly 2.0 Implementation Plan

This plan follows the owner-approved Supabase-first direction. It is a staged refactor of the existing product; the existing Builder and legacy data remain available until verified migration and explicit cutover approval.

## Workstreams and dependencies

1. **Foundation / identity and account recovery**
   - Central Supabase Auth for OAuth and email/password.
   - Worker verifies Supabase access tokens; no frontend service-role key.
   - Backup-code issuance, one-time consumption, password recovery, abuse controls and account-security UI.
   - Supabase control-plane schema and RLS.
2. **Control plane**
   - Profiles, organizations, memberships, projects, data connections, entitlements, usage and audit records.
   - Migrate Worker organization/project APIs behind a repository/provider layer.
3. **Organization Console and routes**
   - Preserve current console behaviors; introduce `/org/:orgId` and `/org/:orgId/pj/:projectId/...`.
   - Switcher, members/settings/billing entry points with real data and explicit unsupported states.
4. **Project Panel**
   - Project overview shell, working tools and consistent breadcrumb/navigation.
   - Keep existing Builder/CMS/Inbox/Assets/Publishing/Versions screens; do not expose dead links.
5. **Website data providers**
   - Canonical schema and provider contract shared by BYO Supabase and managed Supabase.
   - BYO credentials encrypted at rest and used only by the Worker gateway; no silent provider fallback.
6. **Publishing**
   - Durable bounded job lifecycle, immutable publication versions, retries, recovery and load/subrequest tests.
7. **Billing**
   - Server-side Gumroad verification, license ownership, entitlements, bounded daily reconciliation and cron authentication.
8. **Legacy migration and cutover**
   - Dry run, ID mapping, validation, conflict reports, export/recovery and idempotent import.
   - No remote migration or production switch until owner approval.
9. **Documentation and validation**
   - Setup, security, provider, billing, publishing, migration, test and deployment documentation.

## Migration order

1. Audit current D1, Drive/Sheets, Builder, CMS, Inbox, assets, publishing and routes.
2. Create additive Supabase control-plane migrations and RLS tests.
3. Add authenticated Worker gateway/repository boundary; preserve D1 adapter during transition.
4. Implement account recovery and canonical routes.
5. Add BYO provider/schema setup and a separate managed-provider adapter.
6. Migrate modules one at a time with dual-read/verification where safe; never dual-write secrets or content without idempotency.
7. Rebuild publishing around jobs and immutable artifacts.
8. Implement billing and entitlement enforcement.
9. Dry-run legacy migration and verify export/import counts, IDs, assets and public releases.
10. Obtain explicit owner approval for production cutover; keep rollback to old data path available.

## Architecture decisions selected

- Central Builly Auth and the selected website-data Supabase are different trust domains.
- Never accept a central Auth JWT as authorization to a customer Supabase project. The selected BYO design is a Worker data gateway: validate the central user, validate D1/Supabase membership and project ownership, then use a server-held encrypted customer secret key for PostgREST/Storage. Customer secret keys never reach the browser.
- A customer project publishable key alone cannot safely bypass its RLS for a central Builly user; it is not treated as a secret or as proof of authorization.
- Backup codes are high-entropy single-use recovery secrets. Store keyed hashes and used/revoked state, never recoverable plaintext. Display/download plaintext only once at issue/rotation.
- Email/password recovery is guarded by a backup code and performed server-side via Supabase Auth Admin API. This requires a server-only Supabase secret key with least exposure; a backup code is not itself a Supabase session or password.
- Google sign-in remains an optional Supabase Auth provider; it is separate from Google Drive/Sheets, which become optional legacy/future integrations.

## Risks and owner actions

- Supabase project URL, publishable key, Google OAuth provider credentials, Worker-only Supabase Secret key, legacy service-role JWT for Auth Admin password updates, and Worker backup-code pepper must be configured by the owner.
- Reusing existing D1 owner IDs depends on verified identity mappings; never merge by email.
- User-supplied BYO URLs create SSRF risk. Only canonical `<project-ref>.supabase.co` HTTPS URLs will be accepted; no arbitrary hosts or redirects.
- Gumroad recurring billing status semantics must be confirmed against current official API evidence before entitlement expiration logic is shipped.
- Managed Supabase provisioning, quotas and pricing need operational thresholds and owner approval; Free tier is not a production SLA.

## Rollback

- Keep all existing D1 tables, Drive/Sheets records and published immutable artifacts.
- Migrations are additive. Do not delete legacy data, rotate existing encryption keys, or overwrite user workspaces.
- Feature-flag provider/auth route cutover. Roll back by restoring prior app/API route configuration, not by dropping migrated tables.
- Export all user/provider mappings and verify a sample restore before cutover.

## Acceptance criteria per phase

- Authentication/recovery: tests for login, signup, logout, session verification, backup-code rotation/use/replay, failed password reset, rate limits and no secrets in logs/responses.
- Control plane: RLS and Worker authorization tests prove cross-organization/project isolation.
- Providers: tests prove the same use cases against both providers, no silent fallback, and inaccessible credentials.
- Console/routes: deep links, refresh, access denied, empty/error states and mobile layout tested.
- Publishing: bounded work, idempotent retries, concurrency protection, partial-failure recovery, rollback and public/private isolation.
- Billing: wrong product, refund, dispute, cancellation, failed renewal, outage grace and duplicate activation tested.
- Migration: dry-run idempotency, stable IDs, duplicate detection, missing asset reports, and post-import verification.

## Current progress

- Audit and implementation plan complete; Organization/Project pages and route gaps documented.
- Supabase Auth email/password and Google paths, Worker token verification, backup-code UI/API and canonical route generation implemented locally.
- Backup-code and initial control-plane migrations have been applied to the configured Supabase project using `DATABASE_URL`. Supabase Auth Admin behavior and Worker secrets still require owner configuration and end-to-end validation.
- Control-plane RLS policies are in place but are not connected to Worker APIs. pgTAP RLS tests have not yet been run against a local/disposable Supabase stack.
- Full dual-provider data plane, control-plane API migration, Gumroad billing and bounded publishing jobs are not complete.
- No production deployment, remote migration or production data change has been performed.
