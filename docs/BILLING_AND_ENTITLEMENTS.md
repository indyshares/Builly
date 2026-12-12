# Billing and Entitlements

## Target separation

Gumroad purchase/license verification produces an entitlement. Authorization checks the entitlement for managed-cloud operations; UI state and submitted prices are never proof of payment.

## States

Target states include inactive, pending_verification, active, past_due, cancellation_pending, expired, refunded, disputed and suspended. Preserve last verified access through bounded API outages; never infer paid-through dates from sale date alone.

## Current status

Gumroad product URL placeholders exist. License activation, verified purchase records, reconciliation, entitlement enforcement, quotas and expired-account export/read-only behavior are not implemented. Initial monthly/yearly price targets are THB 59/649, not unlimited usage.
