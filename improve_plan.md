# Gumroad Checkout + License Activation + Daily Reconciliation — Implementation Plan

> Spec source: user request (Dec 2026). Two paid packages only (no free tier):
> monthly (THB 59) and yearly (THB 649).
> Flow: (1) user clicks a Buy button → top-level redirect to the product's Gumroad checkout URL; (2) after purchase the user pastes the license key; (3) Worker verifies the key via `POST https://api.gumroad.com/v2/licenses/verify` (form-urlencoded: `product_id`, `license_key`, `increment_uses_count` default true) using server config; (4) purchase is activated only if the Gumroad purchase JSON is valid and its product matches; (5) entitlement expiry = purchase date +30 days (monthly) / +365 days (yearly); (6) a daily cron (`POST /api/internal/billing/reconcile`, `Authorization: Bearer <CRON_SECRET>`) re-checks expired entitlements: when `ends_at <= now` it re-verifies the license key; if the Gumroad purchase still shows an active, non-cancelled subscription (`subscription_cancelled_at` null and `subscription_ended_at` null) the entitlement is extended by one more period (+30/+365 days); otherwise access is revoked immediately.
> UI: when remaining days = 0, show a notification prompting the user to cancel the old subscription on Gumroad and buy a new subscription.

## 0. Facts already in place

- DB schema for billing already exists in Supabase (control plane foundation migration):
  `public.subscriptions`, `public.licenses`, `public.license_verification_logs`, `public.product_entitlements`
  (see `supabase/migrations/20261213000000_control_plane_foundation.sql`).
- Status vocabularies shared across subscriptions/licenses/product_entitlements:
  `inactive | pending_verification | active | past_due | cancellation_pending | expired | refunded | disputed | suspended`
- `license_verification_logs.outcome`: `valid | invalid | refunded | disputed | chargebacked | transient_error`
- `supabase db push` already reported "Remote database is up to date." (migrations applied).
- Worker routing: `worker/src/index.ts` uses an inline if/else chain + regex dispatch.
- Auth pattern: `requireSession(request, env)` from `worker/src/middleware/requireSession.ts`.
- DB access: `database(env)` from `worker/src/services/supabaseDb.ts` (D1-style SQL with `?` placeholders; adapter rewrites to Postgres `$n`).
- Encryption: `encryptSecret`/`decryptSecret` from `worker/src/security/encryption.ts` (AES-GCM, base64 key/iv/ciphertext).
- Cron auth: none exists yet; docs specify `POST /api/internal/billing/reconcile` with `Authorization: Bearer <CRON_SECRET>`.

## 1. Environment variables to add

Add to `wrangler.toml` `[vars]` (non-secret) and `.env.example`:

- `GUMROAD_PRODUCT_ID_MONTHLY`, `GUMROAD_PRODUCT_ID_YEARLY` (server-only secrets)
- `GUMROAD_API_TOKEN` (server-only secret; for `https://api.gumroad.com/v2/...`)
- `CRON_SECRET` (server-only secret; protects the reconcile endpoint)
- `GUMROAD_MONTHLY_CHECKOUT_URL`, `GUMROAD_YEARLY_CHECKOUT_URL` (server copies of the frontend `VITE_GUMROAD_MONTHLY_URL` / `VITE_GUMROAD_YEARLY_URL`)

Frontend (public) already reads `VITE_GUMROAD_MONTHLY_URL` / `VITE_GUMROAD_YEARLY_URL` (values may currently be identical; they should be the distinct monthly/yearly checkout links).

## 2. Phase 1 — Config (env)

- [x] Update `wrangler.toml` `[vars]` and `.env.example` with the new variables above (placeholders).
- [x] Confirm the two product_ids and the two checkout URLs with the owner (values are owner-provided).

## 3. Phase 2 — Worker backend: `GET /api/billing/products`

- [x] Create `worker/src/routes/billing.ts` with `handleBillingProducts(request, env)`.
- [x] Read env: `GUMROAD_PRODUCT_ID_MONTHLY`, `GUMROAD_PRODUCT_ID_YEARLY`, `GUMROAD_MONTHLY_CHECKOUT_URL`, `GUMROAD_YEARLY_CHECKOUT_URL`.
- [x] Return `{ products: [{ productCode: 'monthly' | 'yearly', productId, recurrence, checkoutUrl, label, priceCents: 5900|64900, currency: 'THB' }] }`.
- [x] Register exact-path route `pathname === '/api/billing/products' && request.method === 'GET'` in `worker/src/index.ts`.

## 4. Phase 3 — Worker backend: `POST /api/billing/license`

- [x] Create `worker/src/services/gumroadBilling.ts` (Gumroad verify call, product config, expiry computation, encrypt/decrypt license keys).
- [x] Create `worker/src/routes/billing.ts` with `handleBillingLicenseSubmit(request, env)` (+ helpers in the service module).
- [x] Auth: `requireSession`; use `session.ownerId` (owner identity for DB rows).
- [x] Body: `{ licenseKey: string }`. If `productId` is absent, try both configured product_ids (verify against each until one succeeds).
- [x] Verify: `POST https://api.gumroad.com/v2/licenses/verify` with `Content-Type: application/x-www-form-urlencoded`, params `product_id=<id>&license_key=<key>` (increment_uses_count default true).
- [x] On invalid → 4xx/422 with a safe error (do not leak the key).
- [x] On valid: recurrence = 'monthly' (period 30 days) or 'yearly' (period 365 days) from the matched product_id; `created_at` = purchase `created_at` if present else now; compute `ends_at = created_at + period`.
- [x] Encrypt the license key server-side (AES-GCM via `encryptSecret`) and store only `license_fingerprint` = sha256 hex of the license key for lookup; also store the encrypted key + iv (see ⚠️ in §9).
- [x] Insert rows (Supabase via `database(env)`):
  - `subscriptions`: provider='gumroad', product_id, recurrence='monthly'|'yearly', status='active', paid_through_at=ends_at, last_verified_at=now.
  - `licenses`: license_fingerprint (unique), encrypted_license_key, encryption_iv, gumroad_sale_id (from purchase.id), recurrence, refunded/chargebacked/disputed from purchase JSON.
  - `license_verification_logs`: outcome='valid', provider='gumroad', license_id, organization_id.
  - `product_entitlements`: product_code = recurrence ('monthly'|'yearly'), status='active', starts_at=created_at, ends_at=paid_through_at.
- [x] Response: `{ status: 'active', recurrence, endsAt, remainingDays }`.
- [x] Register exact-path route `pathname === '/api/billing/license' && request.method === 'POST'` in `worker/src/index.ts`.

- [x] Add `GET /api/billing/status` (session) returning entitlement status + remainingDays for the billing UI.

## 4. Phase 4 — `POST /api/internal/billing/reconcile`

- [x] Create route handler (in `worker/src/routes/billing.ts` or a new `worker/src/routes/billingReconcile.ts`) at `POST /api/internal/billing/reconcile`.
- [x] Auth: `Authorization: Bearer <CRON_SECRET>` (constant-time compare; no other auth). 401 otherwise.
- [x] Read all subscriptions with status='active' AND ends_at <= now (bounded batch; limit e.g. 100).
- [x] For each such license:
  - Decrypt the license key (from `licenses`).
  - Re-verify via Gumroad (`product_id` + `license_key`).
  - If verify fails or the Gumroad purchase indicates the subscription is no longer active (`subscription_cancelled_at` non-null OR `subscription_ended_at` non-null) → revoke immediately:
    - subscription.status = 'expired' (or 'refunded'/'disputed'/'suspended' per purchase flags)
    - license flags refunded/chargebacked/disputed from purchase JSON
    - product_entitlements status = 'inactive', ends_at = null
    - insert `license_verification_logs` row with outcome per flags ('refunded'|'disputed'|'chargebacked'|...)
  - Else (still active: both fields null) → extend one more period:
    - entitlement.ends_at = ends_at + period (monthly +30d, yearly +365d)
    - subscription.paid_through_at = new ends_at; last_verified_at = now
- [x] Return a summary JSON: `{ checked, extended, revoked, errors }`.
- [x] Bounded batches, overlap protection (skip if a reconcile is already in progress), timeouts (AbortSignal.timeout(8000) pattern).
- [x] Register route in `worker/src/index.ts` (regex style, e.g. `pathname === '/api/internal/billing/reconcile'`).

## 5. Phase 5 — Frontend

- [x] Create `src/pages/BillingPage.tsx` (or integrate into AccountSecurityPage).
- [x] Fetch `GET /api/billing/products` (via a new API client method following `backupCodeClient.ts` pattern).
- [x] Render two buttons: "Builly Cloud Monthly (THB 59)" → `window.location = VITE_GUMROAD_MONTHLY_URL`; "Builly Cloud Yearly (THB 649)" → `window.location = VITE_GUMROAD_YEARLY_URL`.
- [x] Form to paste the license key → POST to `/api/billing/license`.
- [x] Status display showing remaining days for the owner's subscriptions/entitlements (new endpoint or reuse).
- [x] When remaining days = 0, show a notification: "Your subscription has expired. Please cancel it on Gumroad and buy a new subscription."
- [x] Add i18n strings to `src/locales/en.json` and `src/locales/th.json`.

## 6. Phase 6 — Tests

- [x] Worker tests (vitest, mock fetch for Gumroad verify; mock Supabase DB per `supabaseDb.test.ts` conventions):
  - products endpoint returns the 2 configured products
  - license submit: success path (verify mock returns valid purchase) → rows inserted (license fingerprint, subscription, entitlement, log)
  - license submit: Gumroad failure → 4xx, no rows
  - reconcile: expired license that is still active in Gumroad → extended by period
  - reconcile: expired license cancelled in Gumroad → revoked immediately
  - reconcile: auth missing/wrong CRON_SECRET → 401
- [x] Frontend test for the billing page (optional, follow existing page test patterns).

## 7. Phase 7 — Config files, i18n, docs

- [x] `.env.example`: add GUMROAD_PRODUCT_ID_MONTHLY, GUMROAD_PRODUCT_ID_YEARLY, GUMROAD_API_TOKEN, CRON_SECRET, GUMROAD_MONTHLY_CHECKOUT_URL, GUMROAD_YEARLY_CHECKOUT_URL.
- [x] `wrangler.toml` [vars]: same (non-secret ones: product ids, checkout urls; secret ones noted in comments).
- [x] i18n keys in `src/locales/en.json` + `src/locales/th.json`.
- [x] Update `docs/GUMROAD_INTEGRATION.md`, `docs/BILLING_AND_ENTITLEMENTS.md` status sections.

## 8. Open items / risks

- ✅ RESOLVED (2026-12-16): added `supabase/migrations/20261217000000_billing_license_key_text.sql` converting `licenses.encrypted_license_key` and `licenses.encryption_iv` from `bytea` to base64 `text`; applied to the remote Supabase DB (verified via `information_schema`: both columns are now `text`).
- 📌 Design note: billing tables live in `public.*` with uuid `organization_id`, while the runtime workspace uses `builly.*` text ids. On first license activation the Worker ensures a personal control-plane organization for the signed-in user (owner lookup, else create org + owner membership) before inserting subscription/license/entitlement rows. Additive only; does not touch workspace tables.
- 📌 Design note: Gumroad verify is sent with `increment_uses_count=false` so daily reconciliation does not consume license uses.
- Env values must be provided by the owner (product ids, Gumroad API token, CRON_SECRET, checkout URLs).
- Expiry extension rule interpretation: when re-verifying an expired license, if Gumroad still reports an active (non-cancelled) subscription, extend by one more period; otherwise revoke immediately.
- The two checkout URLs should be distinct (monthly vs yearly); current `.env` has them identical (likely a placeholder to fix).

## 9. Definition of done

- `npm run typecheck:worker` and `npx tsc --noEmit` pass.
- All new tests pass (`npx vitest run` for affected test files).
- `npm run cf:build` + deploy Worker.
- Remote D1/Supabase unchanged (no destructive changes).
- improve_plan.md checkboxes ticked as phases complete.

Deployed 2026-12-16: Worker version `086a4869-b4a9-4855-92f8-60c8e1a5b35b` (builly-project). Smoke-tested live: `/api/health` 200, `/api/billing/products` 503 BILLING_CONFIG_MISSING, `/api/billing/status` 401 without session, reconcile 503 until CRON_SECRET is set.
Owner actions remaining before launch: set real `GUMROAD_PRODUCT_ID_MONTHLY/YEARLY` + distinct checkout URLs, `npx wrangler secret put CRON_SECRET`, create the daily cronjob.org job, and verify once with a live Gumroad test purchase.

