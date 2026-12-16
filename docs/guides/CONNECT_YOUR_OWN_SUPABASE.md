# Connect Your Own Supabase

BYO Supabase connections are supported by the Worker gateway. The browser never receives your Supabase secret key, and Builly treats your Supabase Auth identity only as Builly owner identity — it is not authorization for your project data.

## 1. Prepare the Supabase project

1. Sign in at [supabase.com](https://supabase.com), create an Organization, then **New project**. Save the database password privately and choose a region near your users.
2. Open **Project Settings → API Keys** and note the Project URL and secret key. The URL must be the canonical `https://<project-ref>.supabase.co` form.
3. Run [`supabase/customer_schema/builly_project_documents.sql`](../../supabase/customer_schema/builly_project_documents.sql) in the project's SQL editor. It creates one namespaced table and does not overwrite existing tables. The gateway tests for this table before activating the connection.

## 2. Connect in Builly

1. Open a project in the Console, then open **Database setup** (the `/workspace` page).
2. Choose **Connect your own Supabase**.
3. Enter a connection name, the HTTPS Project URL and the secret key. A publishable key may be supplied as an optional public identifier.
4. Builly tests the connection server-side, encrypts the secret with `TOKEN_ENCRYPTION_KEY`, and activates the provider for that project only. The previous provider becomes `disconnected`; no data is deleted.

## Secret key safety

- The secret key has administrative/RLS-bypass power. Only enter it on the Builly database setup page served over HTTPS.
- It is stored encrypted, never returned by an API, never logged, and never included in a browser bundle.
- Do not send database passwords or secret keys in support chats.
- Backups, compute, storage and bandwidth follow your Supabase plan limits and billing. Free capacity is not an availability guarantee.

## Troubleshooting

- `SCHEMA_MISSING` — install the customer schema above.
- `ENDPOINT_NOT_SUPABASE` — use the canonical `https://<project-ref>.supabase.co` URL.
- `CONNECTION_SECRET_MISSING` — reconnect the provider; the encrypted secret is unavailable.
- `DOCUMENT_CONFLICT` — another write saved a newer revision; reload before saving again.

Changing providers does not migrate or delete existing Google Drive/Sheets data. A verified migration tool is required before the legacy source can be retired.
