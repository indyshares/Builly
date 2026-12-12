# cronjob.org License Reconciliation

## Status

`POST /api/internal/billing/reconcile` is not implemented; do not configure a production cron yet.

Target setup after release: create a cronjob.org job every 24 hours, POST to the internal reconciliation endpoint and set `Authorization: Bearer <CRON_SECRET>`. Store `CRON_SECRET` only as a Worker Secret. The endpoint will use bounded batches, overlap protection, rate limits, timeouts and safe summaries; a transient Gumroad outage must not immediately revoke a valid last-known entitlement.
