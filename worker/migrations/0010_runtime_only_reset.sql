-- DESTRUCTIVE / FUTURE MIGRATION — DO NOT APPLY YET.
--
-- This migration deletes ALL existing D1 tables and recreates only the
-- non-owner operational state that a Supabase-first Worker still needs at
-- the edge. Owner-scoped data (organizations, projects, sites, registries,
-- credentials, sessions, documents, idempotency journals) must already live
-- in Supabase and the Worker code must already be migrated before this file
-- is applied. Applying it early will permanently delete D1 data and break
-- legacy endpoints.
--
-- Preconditions before `wrangler d1 migrations apply DB --remote`:
--   1. Verified Supabase backup of all owner-scoped data.
--   2. Worker no longer queries the dropped tables.
--   3. Stakeholder approval for irreversible D1 data loss.

-- NOTE: D1 executes each migration file inside a transaction, where
-- `PRAGMA foreign_keys = OFF` is silently ignored. FK enforcement therefore
-- stays ON, so the DROP order below must be child-before-parent.
PRAGMA foreign_keys = OFF;

-- Drop every legacy/owner-scoped table. IF EXISTS keeps this file rerunnable
-- after a partial cleanup. The Wrangler bookkeeping table is never touched.
DROP TABLE IF EXISTS data_connection_credentials;
DROP TABLE IF EXISTS data_connections;
DROP TABLE IF EXISTS cloud_data_documents;
DROP TABLE IF EXISTS account_backup_code_rate_limits;
DROP TABLE IF EXISTS backup_code_rate_limits;
DROP TABLE IF EXISTS auth_audit_logs;
DROP TABLE IF EXISTS oauth_transactions;
DROP TABLE IF EXISTS auth_sessions;
DROP TABLE IF EXISTS external_identities;
DROP TABLE IF EXISTS accounts;
DROP TABLE IF EXISTS management_cache;
DROP TABLE IF EXISTS public_runtime_artifacts;
DROP TABLE IF EXISTS projection_repair_queue;
DROP TABLE IF EXISTS operations_projection;
DROP TABLE IF EXISTS console_operation_idempotency;
-- FK-safe order: every child table must be dropped before its parent.
-- D1 runs each migration file inside a transaction, so `PRAGMA foreign_keys = OFF`
-- above is a no-op and FK enforcement stays ON. `sites` references `projects`
-- and `organizations`; leaving it behind made the DROP of `organizations` cascade
-- into `sites` and fail with "no such table: main.projects".
DROP TABLE IF EXISTS workspace_resources;
DROP TABLE IF EXISTS project_modules;
DROP TABLE IF EXISTS sites;
DROP TABLE IF EXISTS projects;
DROP TABLE IF EXISTS organization_members;
DROP TABLE IF EXISTS organizations;
DROP TABLE IF EXISTS runtime_rate_limits;
DROP TABLE IF EXISTS form_submission_idempotency;
DROP TABLE IF EXISTS site_form_destinations;
DROP TABLE IF EXISTS site_dataset_resources;
DROP TABLE IF EXISTS site_release_history;
DROP TABLE IF EXISTS site_registry;
DROP TABLE IF EXISTS workspace_credentials;
DROP TABLE IF EXISTS oauth_states;

PRAGMA foreign_keys = ON;

-- 1. Ephemeral OAuth state (no canonical owner data; expires quickly).
CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  return_to TEXT NOT NULL,
  frontend_origin TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states (expires_at);

-- 2. Public form submission de-duplication (functional state, not owner content).
CREATE TABLE IF NOT EXISTS form_submission_idempotency (
  idempotency_key TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  form_id TEXT NOT NULL,
  submission_id TEXT NOT NULL,
  inbox_item_id TEXT NOT NULL,
  status TEXT NOT NULL,
  error_detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- 3. Rebuildable public runtime artifact cache.
CREATE TABLE IF NOT EXISTS public_runtime_artifacts (
  site_id TEXT NOT NULL,
  publish_version TEXT NOT NULL,
  build_id TEXT NOT NULL DEFAULT '',
  integrity_hash TEXT NOT NULL DEFAULT '',
  snapshot_json TEXT NOT NULL,
  drive_file_id TEXT NOT NULL DEFAULT '',
  indexed_at TEXT NOT NULL,
  PRIMARY KEY (site_id, publish_version)
);
CREATE INDEX IF NOT EXISTS idx_pub_artifacts_site ON public_runtime_artifacts (site_id, indexed_at DESC);

-- 4. Rebuildable management cache for outage fallback. Contains no OAuth tokens.
CREATE TABLE IF NOT EXISTS management_cache (
  cache_key TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL DEFAULT '',
  canonical_revision INTEGER NOT NULL DEFAULT 1,
  payload_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_synced_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mgmt_cache_owner ON management_cache (owner_id, resource_type, resource_id);

-- 5. Anonymous rate-limit buckets (no owner identity stored).
CREATE TABLE IF NOT EXISTS runtime_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

-- 6. Backup-code recovery rate limits keyed by subject hash only.
CREATE TABLE IF NOT EXISTS backup_code_rate_limits (
  subject_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts >= 0),
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_backup_code_rate_window ON backup_code_rate_limits (window_start);
