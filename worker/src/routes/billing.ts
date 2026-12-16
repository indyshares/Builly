import { requireSession } from '../middleware/requireSession';
import { encryptSecret } from '../security/encryption';
import { database } from '../services/supabaseDb';
import {
  BillingProduct,
  GumroadPurchase,
  addDays,
  getBillingProducts,
  licenseFingerprint,
  parsePurchaseDate,
  periodDays,
  purchaseFlag,
  purchaseRevocation,
  remainingDays,
  verifyLicenseKey,
} from '../services/gumroadBilling';
import { WorkerEnv } from '../types';

export type { BillingProduct };

function jsonError(error: string, status: number, code: string): Response {
  return Response.json({ error, code }, { status });
}

function configMissing(): Response {
  return jsonError('Billing product configuration is missing.', 503, 'BILLING_CONFIG_MISSING');
}

export async function handleBillingProducts(
  request: Request,
  env: WorkerEnv
): Promise<Response> {
  void request;
  const products = getBillingProducts(env);
  if (products.length === 0) return configMissing();
  return Response.json({ products });
}

interface OrganizationRow {
  organization_id: string;
}

interface ExistingLicenseRow {
  license_id: string;
  subscription_id: string;
  subscription_organization_id: string;
  subscription_status: string;
  paid_through_at: string | null;
  license_recurrence: string | null;
}

interface EntitlementRow {
  product_code: string;
  status: string;
  starts_at: string | null;
  ends_at: string | null;
  source_subscription_id: string | null;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function slugPart(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '');
  return cleaned || 'user';
}

async function findPersonalOrganizationId(env: WorkerEnv, userId: string): Promise<string | null> {
  const row = await database(env)
    .prepare(
      'SELECT organization_id FROM public.organizations WHERE owner_user_id = ? ORDER BY created_at ASC LIMIT 1'
    )
    .bind(userId)
    .first<OrganizationRow>();
  return row?.organization_id || null;
}

async function resolvePersonalOrganizationId(
  env: WorkerEnv,
  userId: string,
  email: string
): Promise<string> {
  const existing = await findPersonalOrganizationId(env, userId);
  if (existing) return existing;

  const organizationId = crypto.randomUUID();
  const localPart = (email.split('@')[0] || 'user').trim();
  const baseSlug = slugPart(localPart);
  const slug = `${baseSlug}-${organizationId.slice(0, 8)}`.slice(0, 48);
  const name = (localPart.replace(/\s+/g, ' ').trim() || 'Builly User').slice(0, 120);

  await database(env)
    .prepare(
      "INSERT INTO public.organizations (organization_id, owner_user_id, name, slug, status) VALUES (?, ?, ?, ?, 'active')"
    )
    .bind(organizationId, userId, name.length >= 2 ? name : 'Builly User', slug)
    .run();
  await database(env)
    .prepare(
      "INSERT INTO public.organization_members (member_id, organization_id, user_id, role, status) VALUES (?, ?, ?, 'owner', 'active')"
    )
    .bind(crypto.randomUUID(), organizationId, userId)
    .run();
  return organizationId;
}

async function findLicenseByFingerprint(
  env: WorkerEnv,
  fingerprint: string
): Promise<ExistingLicenseRow | null> {
  return database(env)
    .prepare(
      `SELECT l.license_id, l.subscription_id,
              s.organization_id AS subscription_organization_id,
              s.status AS subscription_status,
              s.paid_through_at,
              l.recurrence AS license_recurrence
       FROM public.licenses l
       INNER JOIN public.subscriptions s ON s.subscription_id = l.subscription_id
       WHERE l.license_fingerprint = ?
       LIMIT 1`
    )
    .bind(fingerprint)
    .first<ExistingLicenseRow>();
}

async function findEntitlementBySubscription(
  env: WorkerEnv,
  subscriptionId: string
): Promise<EntitlementRow | null> {
  return database(env)
    .prepare(
      'SELECT product_code, status, starts_at, ends_at, source_subscription_id FROM public.product_entitlements WHERE source_subscription_id = ? LIMIT 1'
    )
    .bind(subscriptionId)
    .first<EntitlementRow>();
}

function entitlementPayload(row: EntitlementRow | null, fallbackRecurrence: string | null) {
  const endsAt = row?.ends_at ? parsePurchaseDate(row.ends_at) : null;
  const live = Boolean(row && row.status === 'active' && endsAt && endsAt.getTime() > Date.now());
  return {
    status: live ? 'active' : (row?.status || 'inactive'),
    recurrence: row?.product_code || fallbackRecurrence,
    endsAt: endsAt ? endsAt.toISOString() : null,
    remainingDays: remainingDays(endsAt),
  };
}

async function recordVerificationLog(
  env: WorkerEnv,
  licenseId: string,
  organizationId: string,
  outcome: string,
  safeReasonCode: string | null
): Promise<void> {
  await database(env)
    .prepare(
      'INSERT INTO public.license_verification_logs (license_id, organization_id, provider, outcome, safe_reason_code, verified_at) VALUES (?, ?, \'gumroad\', ?, ?, ?)'
    )
    .bind(licenseId, organizationId, outcome, safeReasonCode, new Date().toISOString())
    .run();
}

function purchaseDateIso(purchase: GumroadPurchase, key: string): string | null {
  const parsed = parsePurchaseDate(purchase[key]);
  return parsed ? parsed.toISOString() : null;
}

function purchaseTextId(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  return text || null;
}

export async function handleBillingLicenseSubmit(
  request: Request,
  env: WorkerEnv
): Promise<Response> {
  const { session, errorResponse } = await requireSession(request, env);
  if (errorResponse || !session) {
    return errorResponse || jsonError('Builly session is required.', 401, 'MISSING_SESSION');
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object') throw new Error('invalid body');
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonError('A valid license key is required.', 400, 'LICENSE_KEY_REQUIRED');
  }

  const licenseKey = typeof body.licenseKey === 'string' ? body.licenseKey.trim() : '';
  if (licenseKey.length < 8 || licenseKey.length > 256) {
    return jsonError('A valid license key is required.', 400, 'LICENSE_KEY_REQUIRED');
  }

  const products = getBillingProducts(env);
  if (products.length === 0 || !(env.TOKEN_ENCRYPTION_KEY || '').trim()) {
    return configMissing();
  }

  const requestedProductId =
    typeof body.productId === 'string' && body.productId.trim() ? body.productId.trim() : null;
  const candidates = requestedProductId
    ? products.filter((product) => product.productId === requestedProductId)
    : products;
  if (candidates.length === 0) {
    return jsonError('Unknown billing product.', 400, 'BILLING_PRODUCT_UNKNOWN');
  }

  const userId = session.sessionId || session.ownerId;
  if (!UUID_PATTERN.test(userId)) {
    return jsonError('Billing requires a Builly account session.', 401, 'INVALID_SESSION');
  }

  let matchedProduct: BillingProduct | null = null;
  let matchedPurchase: GumroadPurchase | null = null;
  let sawTransient = false;
  for (const candidate of candidates) {
    const outcome = await verifyLicenseKey(env, candidate.productId, licenseKey);
    if (outcome.kind === 'valid') {
      matchedProduct = candidate;
      matchedPurchase = outcome.purchase;
      break;
    }
    if (outcome.kind === 'transient') sawTransient = true;
  }

  if (!matchedProduct || !matchedPurchase) {
    if (sawTransient) {
      return jsonError(
        'License verification is temporarily unavailable. Please try again.',
        503,
        'BILLING_VERIFICATION_UNAVAILABLE'
      );
    }
    return jsonError('License key is not valid for Builly Cloud.', 422, 'LICENSE_INVALID');
  }

  const revocation = purchaseRevocation(matchedPurchase);
  if (revocation) {
    return jsonError('This license is no longer valid.', 422, 'LICENSE_REVOKED');
  }
  const subscriptionEndedAt = parsePurchaseDate(matchedPurchase.subscription_ended_at);
  if (subscriptionEndedAt) {
    return jsonError('This subscription has ended. Please buy a new subscription.', 422, 'LICENSE_SUBSCRIPTION_ENDED');
  }

  const now = new Date();
  const purchaseCreatedAt = parsePurchaseDate(matchedPurchase.created_at) || now;
  let endsAt = addDays(purchaseCreatedAt, periodDays(matchedProduct.recurrence));
  if (endsAt.getTime() <= now.getTime()) {
    // Renewed Gumroad subscription whose original sale date is old: start the
    // local entitlement period from this activation instead of expiring instantly.
    endsAt = addDays(now, periodDays(matchedProduct.recurrence));
  }

  let fingerprint: string;
  let encrypted: { ciphertext: string; iv: string };
  try {
    fingerprint = await licenseFingerprint(licenseKey);
    encrypted = await encryptSecret(licenseKey, env.TOKEN_ENCRYPTION_KEY);
  } catch {
    return configMissing();
  }

  try {
    const organizationId = await resolvePersonalOrganizationId(env, userId, session.email);
    const nowIso = now.toISOString();
    const endsAtIso = endsAt.toISOString();

    const existing = await findLicenseByFingerprint(env, fingerprint);
    if (existing) {
      if (existing.subscription_organization_id !== organizationId) {
        return jsonError(
          'This license key is already bound to another Builly account.',
          409,
          'LICENSE_ALREADY_BOUND'
        );
      }
      const entitlement = await findEntitlementBySubscription(env, existing.subscription_id);
      await recordVerificationLog(env, existing.license_id, organizationId, 'valid', 'license_reused_same_account');
      return Response.json({
        ...entitlementPayload(entitlement, existing.license_recurrence),
        reused: true,
      });
    }

    const subscriptionId = crypto.randomUUID();
    const licenseId = crypto.randomUUID();
    const db = database(env);

    await db
      .prepare(
        "INSERT INTO public.subscriptions (subscription_id, organization_id, provider, product_id, recurrence, status, paid_through_at, last_verified_at, next_verification_at) VALUES (?, ?, 'gumroad', ?, ?, 'active', ?, ?, ?)"
      )
      .bind(
        subscriptionId,
        organizationId,
        matchedProduct.productId,
        matchedProduct.recurrence,
        endsAtIso,
        nowIso,
        endsAtIso
      )
      .run();

    await db
      .prepare(
        `INSERT INTO public.licenses (license_id, subscription_id, license_fingerprint, encrypted_license_key, encryption_iv, gumroad_sale_id, gumroad_subscription_id, recurrence, refunded, chargebacked, disputed, cancellation_requested_at, subscription_ended_at, subscription_failed_at, last_verified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        licenseId,
        subscriptionId,
        fingerprint,
        encrypted.ciphertext,
        encrypted.iv,
        purchaseTextId(matchedPurchase.id),
        purchaseTextId(matchedPurchase.subscription_id),
        matchedProduct.recurrence,
        purchaseFlag(matchedPurchase, 'refunded') ? 'true' : 'false',
        purchaseFlag(matchedPurchase, 'chargebacked') ? 'true' : 'false',
        purchaseFlag(matchedPurchase, 'disputed') ? 'true' : 'false',
        purchaseDateIso(matchedPurchase, 'subscription_cancelled_at'),
        purchaseDateIso(matchedPurchase, 'subscription_ended_at'),
        purchaseDateIso(matchedPurchase, 'subscription_failed_at'),
        nowIso
      )
      .run();

    await db
      .prepare(
        `INSERT INTO public.product_entitlements (entitlement_id, organization_id, product_code, status, source_subscription_id, starts_at, ends_at, updated_at)
         VALUES (?, ?, ?, 'active', ?, ?, ?, ?)
         ON CONFLICT (organization_id, product_code) DO UPDATE SET
           status = EXCLUDED.status,
           source_subscription_id = EXCLUDED.source_subscription_id,
           starts_at = EXCLUDED.starts_at,
           ends_at = EXCLUDED.ends_at,
           updated_at = EXCLUDED.updated_at`
      )
      .bind(
        crypto.randomUUID(),
        organizationId,
        matchedProduct.recurrence,
        subscriptionId,
        purchaseCreatedAt.toISOString(),
        endsAtIso,
        nowIso
      )
      .run();

    await recordVerificationLog(env, licenseId, organizationId, 'valid', 'license_verified');

    return Response.json({
      status: 'active',
      recurrence: matchedProduct.recurrence,
      endsAt: endsAtIso,
      remainingDays: remainingDays(endsAt, now),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (/unique|duplicate/i.test(message)) {
      return jsonError(
        'This license key is already bound to another Builly account.',
        409,
        'LICENSE_ALREADY_BOUND'
      );
    }
    return jsonError('Billing storage is unavailable.', 503, 'BILLING_STORAGE_UNAVAILABLE');
  }
}

export async function handleBillingStatus(
  request: Request,
  env: WorkerEnv
): Promise<Response> {
  void request;
  const { session, errorResponse } = await requireSession(request, env);
  if (errorResponse || !session) {
    return errorResponse || jsonError('Builly session is required.', 401, 'MISSING_SESSION');
  }
  const userId = session.sessionId || session.ownerId;
  if (!UUID_PATTERN.test(userId)) {
    return Response.json({ status: 'inactive', recurrence: null, endsAt: null, remainingDays: 0, entitlements: [] });
  }

  try {
    const organizationId = await findPersonalOrganizationId(env, userId);
    if (!organizationId) {
      return Response.json({ status: 'inactive', recurrence: null, endsAt: null, remainingDays: 0, entitlements: [] });
    }
    const { results } = await database(env)
      .prepare(
        'SELECT product_code, status, starts_at, ends_at, source_subscription_id FROM public.product_entitlements WHERE organization_id = ? ORDER BY ends_at DESC NULLS LAST'
      )
      .bind(organizationId)
      .all<EntitlementRow>();

    const entitlements = results.map((row) => ({
      productCode: row.product_code,
      status: row.status,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      remainingDays: remainingDays(parsePurchaseDate(row.ends_at)),
    }));
    const primary =
      entitlements.find((row) => row.status === 'active' && row.remainingDays > 0) || entitlements[0] || null;

    return Response.json({
      status: primary ? primary.status : 'inactive',
      recurrence: primary ? primary.productCode : null,
      endsAt: primary ? primary.endsAt : null,
      remainingDays: primary ? primary.remainingDays : 0,
      entitlements,
    });
  } catch {
    return jsonError('Billing storage is unavailable.', 503, 'BILLING_STORAGE_UNAVAILABLE');
  }
}
