# Data Model (Target)

This is the intended normalized model. The initial additive central control-plane foundation in `supabase/migrations/20261213000000_control_plane_foundation.sql` has been applied to the configured Supabase project; it does not replace the current D1 source of truth yet.

## Control plane

- `profiles`: central Auth user profile, keyed by `auth.users.id`.
- `organizations`: owner/plan/status and timestamps.
- `organization_members`: unique `(organization_id,user_id)`, role and status.
- `organization_invitations`: email, role, expiry and single-use token hash.
- `projects`: one organization, stable UUID, slug unique within organization.
- `project_members`: only if project-specific membership is needed; otherwise inherit organization role.
- `data_connections`: provider kind, safe URL/project ref, owner and status.
- `data_connection_credentials`: authenticated encrypted secret references; never return decrypted values.
- `subscriptions`, `licenses`, `product_entitlements`, `usage_counters`, `cloud_provisioning_jobs`, `audit_logs`.
- `legacy_id_mappings` to keep D1's existing non-UUID identifiers mapped without rewriting or deleting legacy records.

The foundation migration creates these central tables with constrained roles/states, indexes, RLS, scoped authenticated read policies and service-role-only writes. Secret connection credentials and license material are not exposed to authenticated users. `supabase/tests/20261213000000_control_plane_rls.test.sql` provides pgTAP isolation checks; it still needs to be run against a disposable Supabase/local stack.

## Website data plane

Real product concepts identified in source include sites, pages/configuration, themes, CMS types/records, inbox submissions, assets, publication snapshots and version history. Canonical schema should use stable UUID primary keys and project/site foreign keys; JSONB is for flexible builder configuration only.

The actual existing source-of-truth remains split across D1, Google Drive/Sheets and browser drafts. Do not copy over or drop legacy records until ID mapping, dry-run validation, asset checks and owner approval exist.

## Current schema

Existing D1 migrations are under `worker/migrations/` through `0008`. The new `supabase/migrations/20261212000000_account_backup_codes.sql` is a separate central-auth security migration; it is not the full target control-plane schema.
