# Deployment

## Frontend

Configure `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` and the Console API base URL in the build environment. Publishable keys may be in the browser bundle; secret/service-role keys may not.

## Worker

Set runtime variables and secrets on Worker `builly-project` only. Current recovery requires `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `BACKUP_CODE_PEPPER` and exact `ALLOWED_FRONTEND_ORIGINS`. Google Workspace OAuth secrets remain separate and only apply to the optional Drive/Sheets integration.

Deploying Worker code does not apply remote D1 or Supabase migrations automatically. Review and apply migrations as a separate owner-approved operation. Do not deploy or migrate production as part of local validation.

No GitHub Actions workflow is present in this repository. A push-triggered deploy may be configured through Cloudflare's Git integration, but that external configuration was not verifiable here. Confirm it in the Cloudflare dashboard before relying on automatic deployment.
