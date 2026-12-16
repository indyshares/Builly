# cronjob.org License Reconciliation

## Status

`POST /api/internal/billing/reconcile` is implemented. It re-verifies expired
Builly Cloud subscriptions against Gumroad once a day: still-active
subscriptions are extended by one period (30/365 days), cancelled, ended,
refunded, disputed or invalid purchases lose Builly Cloud access immediately,
and transient Gumroad outages preserve the last verified access.

## Setup

1. Store the secret (Worker secret only, never commit it):

   ```bash
   npx wrangler secret put CRON_SECRET
   ```

2. Create a cronjob.org job every 24 hours:

   - URL: `https://<WORKER_URL>/api/internal/billing/reconcile`
   - Method: `POST`
   - Header: `Authorization: Bearer <CRON_SECRET>`

3. The endpoint responds with a summary JSON
   (`{ checked, extended, revoked, errors }`). `401` means the bearer secret
   did not match; `503` means `CRON_SECRET`/`TOKEN_ENCRYPTION_KEY` is not
   configured on the Worker; `409` means a previous run is still in progress
   in the same isolate. Batches are bounded (100 subscriptions per run,
   oldest `paid_through_at` first) and every outcome is written to
   `license_verification_logs`.
