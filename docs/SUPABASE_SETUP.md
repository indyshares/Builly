# Supabase Setup

Central Builly Auth currently requires a project URL and publishable key in the frontend build, plus URL/key variables in the Worker for access-token verification. The account recovery feature additionally requires Worker-only `SUPABASE_SECRET_KEY` and `BACKUP_CODE_PEPPER`, and the two additive migrations listed in `AUTH_SETUP.md`.

The full control-plane schema, RLS model, website data-plane schema and customer-project connection gateway are not complete. Do not use the recovery-code migration as a complete Builly schema. See [Connect Your Own Supabase](guides/CONNECT_YOUR_OWN_SUPABASE.md) for the current limitation.
