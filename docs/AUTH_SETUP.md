# Supabase Auth setup

Sign in and automatic account signup use Supabase Auth. Google Workspace access is a separate OAuth connection and is not used as the Builly login session.

## Frontend configuration

The production app bundles the project's public Supabase URL and publishable key as defaults, so a Cloudflare build does not silently ship with Auth disabled. For local/preview projects, these build-time variables can override those public defaults (publishable keys are safe to expose in the browser):

- `VITE_SUPABASE_URL` — Supabase Project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY` — project publishable key (legacy anon key is also accepted)
- `VITE_CONSOLE_API_BASE_URL=same-origin` for production, or the Worker API origin for a separate preview

For local development, put them in `.env.local` and restart Vite.

## Supabase dashboard

1. In **Authentication → Providers → Google**, enable Google and enter the OAuth client ID and client secret.
2. Add the Supabase callback shown in that provider's setup instructions to Google Cloud Console's **Authorized redirect URIs**. It normally has this form:
   `https://<project-ref>.supabase.co/auth/v1/callback`
3. In **Authentication → URL Configuration**, set the production Site URL and add redirect URLs for:
   - `https://builly.indyshares.com/auth/callback`
   - the exact local and preview callback URLs you use, such as `http://localhost:3000/auth/callback`
4. If Google's consent screen is in **Testing**, add each account that needs to sign in under **Test users**, or publish/verify the Google OAuth app as appropriate. Supabase does not bypass Google's consent-screen restrictions.

Google OAuth through Supabase automatically creates a Supabase user on the first successful sign-in (unless signups are disabled).

## Cloudflare Worker

The Worker verifies Supabase access tokens using Supabase Auth's `/auth/v1/user` endpoint. The production URL and publishable key are public `[vars]` in root `wrangler.toml`. For a different environment, configure these on Worker `builly-project`:

- `SUPABASE_URL` — same Project URL
- `SUPABASE_PUBLISHABLE_KEY` — same publishable key (or `SUPABASE_ANON_KEY` for older projects)
- `ALLOWED_FRONTEND_ORIGINS` — exact frontend origins, comma-separated

For the account recovery-code feature, also configure these **Worker secrets**:

- `SUPABASE_SECRET_KEY` — required only for privileged Auth Admin updates and protected recovery-code RPCs. It bypasses RLS; never expose it in a browser or logs.
- `SUPABASE_SERVICE_ROLE_KEY` — legacy service-role JWT for Supabase Auth Admin password mutation. The newer `sb_secret_` key is sent only as `apikey`; it is not a JWT and must not be sent as `Authorization: Bearer`. Keep the legacy key server-only and replace this path once Supabase documents/supports the Auth Admin mutation with new secret keys.
- `BACKUP_CODE_PEPPER` — generate a unique high-entropy secret used to HMAC backup codes and rate-limit subjects. Keep it stable; rotating it invalidates all issued backup codes.

Apply `supabase/migrations/20261212000000_account_backup_codes.sql` to the central Supabase project and `worker/migrations/0008_backup_code_rate_limits.sql` to D1 before enabling recovery. The Supabase migration exposes no backup-code rows to `anon` or `authenticated`; only service-role RPCs can read or mutate them.

The Worker does **not** need a Supabase secret/service-role key for ordinary session verification. It is used only for privileged recovery operations. Never expose one in `VITE_*`.

### Recovery migration and secret setup

1. The Supabase migrations `20261212000000_account_backup_codes.sql`, `20261213000000_control_plane_foundation.sql`, `20261214000000_data_provider_providers.sql` and `20261215000000_managed_project_documents.sql` have been applied to the configured Supabase project using the local `DATABASE_URL` (the direct pooler DNS did not resolve in this environment). To apply future SQL migrations, review the pending list first with `npx supabase db push --dry-run --remote="$DIRECT_URL"`; if DNS fails, use the same command with `DATABASE_URL`; then run `npx supabase db push --remote=<url>` and confirm the target before accepting.
2. Apply D1 migration `worker/migrations/0008_backup_code_rate_limits.sql` to the `builly-project` database. A Worker deploy does not apply D1 migrations automatically.
3. Set the two non-secret Worker variables in the Cloudflare dashboard: `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`.
4. Add Worker secrets to `builly-project`:

   ```sh
   npx wrangler secret put SUPABASE_SECRET_KEY --name builly-project
   npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --name builly-project
   npx wrangler secret put BACKUP_CODE_PEPPER --name builly-project
   ```

   `SUPABASE_SERVICE_ROLE_KEY` is the legacy service-role JWT used only as the Auth Admin bearer credential. The Worker sends a new `sb_secret_...` key only in `apikey`, never as a bearer JWT. Keep both keys server-side. Generate `BACKUP_CODE_PEPPER` locally with a cryptographic random generator (for example, PowerShell's `RandomNumberGenerator` and Base64 encoding), and preserve it: changing it invalidates every issued recovery code.

5. Test signup, sign-in, issue/download, use-one-code reset, replay rejection, all-codes-used popup and a second reset using a non-production Supabase project before enabling this for real users.

Existing Google identity ownership is retained when Supabase returns a linked Google identity that matches a Builly D1 identity. No users are linked by email alone. A user signing in with a different provider/account will have a different owner ID.
