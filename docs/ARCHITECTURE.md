# Target Architecture

## Trust and ownership boundaries

- **Central control plane:** Builly Supabase Auth and PostgreSQL for profiles, organizations, membership, projects, connection registry, entitlements, usage and audit.
- **Website data plane:** a selected provider per project: BYO Supabase or Builly-managed Supabase.
- **Execution:** React/Vite client, Cloudflare Worker gateway, Static Assets/CDN and public immutable runtime.
- **External services:** Gumroad for purchases and cronjob.org for scheduled license reconciliation. Google Workspace remains optional/legacy.

The central Auth JWT is not assumed valid for a customer's Supabase project. The chosen BYO approach is a Worker gateway that validates central identity and project membership, retrieves an encrypted BYO secret key server-side, and enforces tenant authorization before accessing PostgREST/Storage.

## Current architecture (not target complete)

The current source still uses D1 for organization/project/control-plane records and Google Drive/Sheets for major website data. Supabase Auth is being introduced for identity. Do not describe the app as a completed dual-provider Supabase product until adapters, schema, RLS, migration and tests exist.

## Core request flow

1. Frontend obtains a central Supabase Auth session.
2. Worker validates the user access token using Supabase Auth.
3. Worker authorizes organization/project membership from the control plane.
4. Data provider resolves only the project's active configured provider.
5. Provider performs an isolated operation; errors never trigger silent fallback.
6. Publish creates immutable artifacts; public runtime reads only committed publication data.

See [DATA_PROVIDER_SPEC.md](DATA_PROVIDER_SPEC.md), [AUTH_AND_SECURITY.md](AUTH_AND_SECURITY.md), and [PUBLISHING_ARCHITECTURE.md](PUBLISHING_ARCHITECTURE.md).
