# Gumroad Integration

## Flow

1. Open a configured monthly/yearly product.
2. User enters license key.
3. Worker calls `POST https://api.gumroad.com/v2/licenses/verify` using server configuration.
4. Validate product identity plus refund, chargeback, dispute, recurrence and subscription lifecycle fields.
5. Encrypt recoverable license keys server-side; store only a safe fingerprint for lookup.
6. Activate an entitlement only after verification; never accept a client-provided product ID as proof.

## Status

Implemented (Dec 2026):

- `GET /api/billing/products` — returns the two configured packages
  (monthly THB 59 / yearly THB 649) with Gumroad checkout URLs. The frontend
  billing page (`/account/billing`) redirects buyers to these URLs.
- `POST /api/billing/license` — session-authenticated license activation.
  The Worker verifies the key against each configured product id
  (`increment_uses_count=false`), rejects refunded/chargebacked/disputed or
  ended subscriptions, encrypts the key with AES-GCM (`TOKEN_ENCRYPTION_KEY`),
  stores a SHA-256 fingerprint for lookup, ensures the user's personal
  control-plane organization, and writes `subscriptions`, `licenses`,
  `license_verification_logs` and `product_entitlements` rows in Supabase.
  Re-submitting the same key for the same account is idempotent; submitting a
  key bound to another account returns `409 LICENSE_ALREADY_BOUND`.
  Expiry is purchase `created_at` + 30 days (monthly) or + 365 days (yearly);
  an active renewed subscription whose original sale date is older starts its
  local period at activation time instead of expiring instantly.
- `GET /api/billing/status` — entitlement status and remaining days for the
  signed-in user. The billing page shows an expired notice at 0 remaining
  days telling the user to cancel the old Gumroad subscription and buy a new
  one.
- `POST /api/internal/billing/reconcile` — daily cron reconciliation
  (see `docs/guides/CRONJOB_ORG_SETUP.md`). Due subscriptions are re-verified;
  still-active Gumroad subscriptions are extended by one period, while
  cancelled/ended/refunded/disputed/invalid purchases revoke access
  immediately. Transient Gumroad errors preserve the last verified access.

Server configuration (Worker vars/secrets):

- `GUMROAD_PRODUCT_ID_MONTHLY`, `GUMROAD_PRODUCT_ID_YEARLY` — vars; the
  `REPLACE_ME_*` placeholders in `wrangler.toml` are treated as unconfigured
  and must be replaced with the real product ids before launch.
- `GUMROAD_MONTHLY_CHECKOUT_URL`, `GUMROAD_YEARLY_CHECKOUT_URL` — vars; must
  be the distinct monthly/yearly checkout links.
- `GUMROAD_API_TOKEN` — optional secret; sent as `access_token` when set.
- `CRON_SECRET` — secret protecting the reconcile endpoint.
- `TOKEN_ENCRYPTION_KEY` — existing secret used for license-key encryption.

Tests mock the Gumroad verify responses; validate once against a live Gumroad
test purchase before launch.
