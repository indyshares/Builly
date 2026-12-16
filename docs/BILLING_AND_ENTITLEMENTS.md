# Billing and Entitlements

## Target separation

Gumroad purchase/license verification produces an entitlement. Authorization checks the entitlement for managed-cloud operations; UI state and submitted prices are never proof of payment.

## States

Target states include inactive, pending_verification, active, past_due, cancellation_pending, expired, refunded, disputed and suspended. Preserve last verified access through bounded API outages; never infer paid-through dates from sale date alone.

## Current status

Implemented (Dec 2026): product listing (`GET /api/billing/products`), license activation with server-side Gumroad verification and encrypted key storage (`POST /api/billing/license`), status reporting (`GET /api/billing/status`), and daily reconciliation (`POST /api/internal/billing/reconcile`). Prices are fixed server-side: monthly THB 59 / yearly THB 649. Not yet implemented: entitlement enforcement inside managed-cloud operations, quota/usage-counter enforcement, and expired-account export/read-only behavior. See `docs/GUMROAD_INTEGRATION.md` for endpoints and required configuration.
