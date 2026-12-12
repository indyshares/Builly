# Builly 2.0 Refactor Audit

Audit date: 2026-12-12. This reflects the source in this repository, not historical audit documents.

## Executive status

The repository contains a substantial working React/Vite Builder and a Cloudflare Worker backed by D1. It is **not yet** the Supabase-first, dual-provider Builly 2.0 described in the product brief. Existing data and Google Drive/Sheets workflows must be preserved while the data plane is migrated incrementally.

## Current implementation

- **Frontend:** React 19, TypeScript, Vite, React Router-like custom history router, i18next, Tailwind.
- **Builder:** Existing visual editor, local drafts, component library, themes, responsive style editing, export.
- **Console:** `ConsolePage` loads organizations, projects, modules, sites and Drive resources through the Worker. It includes organization selection/creation and a project list.
- **Project workspace:** `ProjectDashboardPage` is the project landing panel; dedicated screens exist for CMS, Inbox, Assets, Publishing, Version History and Settings. The Builder opens separately. Not all planned project tools (Domains, Navigation, Forms/Submissions, connection settings) have implemented screens.
- **Routes:** Canonical URL generation now uses `/org/:orgId` and `/org/:orgId/pj/:projectId/:module`; stable project IDs are used. Legacy `/console/orgs/.../projects/...`, `/orgs/...` and `/projects/...` parsers remain. Canonical member/settings/billing/data routes are not all implemented.
- **Control plane/data:** Organization, membership, project, site, module, operation and registry records are in Cloudflare D1. Google Drive/Sheets remain canonical for substantial Builder/CMS/site content and assets. There is no completed BYO Supabase or Builly Cloud data-provider abstraction.
- **Authentication:** Frontend uses Supabase Google and email/password sign-in/sign-up; Worker middleware verifies Supabase access tokens through `/auth/v1/user`. Existing D1 identity/session tables and direct Google-auth implementation remain in compatibility/test code; the old direct Builly Google-login entry point is no longer routed.
- **Account recovery:** Implemented ten one-time hashed backup codes, atomic reserve/finalize functions, server-side password reset, IP rate limiting, security/download screen, and a sign-in popup when no unused codes remain. Supabase/D1 migrations and secrets require owner configuration; live Supabase Auth Admin behavior has not been verified against the owner's project.
- **Authorization:** Worker checks organization/project membership in D1 for protected operations. There is no Supabase RLS tenant model for the control plane or website data plane yet.
- **Publishing:** Worker has project publishing, immutable runtime snapshots, versioning, recovery/journaling and idempotency components. `ownerPublish.ts` still performs extensive synchronous work; a bounded asynchronous publication-job pipeline and measured subrequest budget are not complete.
- **Billing:** Gumroad URL/product env placeholders exist, but license activation, authoritative verification, entitlement lifecycle and reconciliation are not implemented.
- **Database/migrations:** Sequential additive D1 migrations exist through `0008`; the Supabase backup-code and initial control-plane/RLS migrations have been applied to the configured Supabase project. Worker Organization/Project APIs are not connected to the new control plane. The website data-plane schema and RLS integration tests remain incomplete.
- **Security:** Worker secrets are not committed in source templates. The app has exact CORS allowlisting and server-side session verification. BYO endpoint validation/SSRF defenses, encrypted external project credentials and Gumroad internal endpoint security still need implementation.
- **Migration:** Existing Google Drive/Sheets data and D1 relationships are not automatically migrated. Do not switch production providers or delete old records until dry-run/export/verification tooling exists.

## Organization and Project UX answer

**Yes, partially:** the current app already displays Organizations and their Projects, and opening a project ID renders a `ProjectDashboardPage` with links into working modules. Canonical links now use `/org/.../pj/...`, while old routes remain accepted. This is an existing functional console, not the complete proposed Organization Console/Project Panel; several project tools and organization sections are missing. The task did not include the referenced organization/project screenshots, so visual comparison remains unverified.

## Verified gaps

1. Supabase central control-plane schema, RLS, organization membership and project metadata.
2. Data Provider interface and separate BYO Supabase / Builly Cloud implementations.
3. Secure BYO project credential lifecycle and schema/storage installation.
4. Remaining canonical organization routes and missing project tools.
5. Backup-code flows require owner-configured Supabase integration validation.
6. Gumroad license verification, entitlements and scheduled reconciliation.
7. Bounded publish jobs with durable progress/recovery and load/subrequest tests.
8. Dry-run migration, export, conflict reporting and post-migration verification.
9. Self-hosting and operator documentation for the target product.

## Repository state

The worktree is a Git repository on `main`. Before this audit, it already contained in-progress local changes to Supabase login/configuration, CORS and dependency versions; these were preserved. No `mynote.md` exists in the repository.

## Validation baseline

- Frontend typecheck, Worker typecheck and Vite production build: passed.
- Full Vitest suite: 156/156 passed after making the same-origin API URL test explicit and environment-independent.
- Backup-code tests use mocked Supabase/D1 only; real Supabase migrations/Auth Admin and actual downloads need owner-environment validation.
