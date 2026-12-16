import { decryptSecret } from '../security/encryption';
import { database } from '../services/supabaseDb';
import {
  GumroadPurchase,
  addDays,
  parsePurchaseDate,
  periodDays,
  purchaseFlag,
  purchaseRevocation,
  verifyLicenseKey,
} from '../services/gumroadBilling';
import { WorkerEnv } from '../types';

const encoder = new TextEncoder();

function constantTimeEqual(a: string, b: string): boolean {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i];
  return diff === 0;
}

interface DueSubscriptionRow {
  subscription_id: string;
  organization_id: string;
  product_id: string;
  recurrence: string | null;
  paid_through_at: string | null;
  license_id: string;
  encrypted_license_key: string;
  encryption_iv: string;
  entitlement_id: string | null;
  entitlement_ends_at: string | null;
  product_code: string | null;
}

export interface ReconcileSummary {
  checked: number;
  extended: number;
  revoked: number;
  errors: number;
}

let reconcileInProgress = false;

async function recordLog(
  env: WorkerEnv,
  licenseId: string,
  organizationId: string,
  outcome: string,
  safeReasonCode: string
): Promise<void> {
  await database(env)
    .prepare(
      "INSERT INTO public.license_verification_logs (license_id, organization_id, provider, outcome, safe_reason_code, verified_at) VALUES (?, ?, 'gumroad', ?, ?, ?)"
    )
    .bind(licenseId, organizationId, outcome, safeReasonCode, new Date().toISOString())
    .run();
}

async function touchLicenseVerified(env: WorkerEnv, licenseId: string, nowIso: string): Promise<void> {
  await database(env)
    .prepare('UPDATE public.licenses SET last_verified_at = ?, updated_at = ? WHERE license_id = ?')
    .bind(nowIso, nowIso, licenseId)
    .run();
}

async function updateLicenseFromPurchase(
  env: WorkerEnv,
  licenseId: string,
  purchase: GumroadPurchase,
  nowIso: string
): Promise<void> {
  const dateIso = (key: string): string | null => {
    const parsed = parsePurchaseDate(purchase[key]);
    return parsed ? parsed.toISOString() : null;
  };
  await database(env)
    .prepare(
      `UPDATE public.licenses
       SET refunded = ?, chargebacked = ?, disputed = ?,
           cancellation_requested_at = ?, subscription_ended_at = ?, subscription_failed_at = ?,
           last_verified_at = ?, updated_at = ?
       WHERE license_id = ?`
    )
    .bind(
      purchaseFlag(purchase, 'refunded') ? 'true' : 'false',
      purchaseFlag(purchase, 'chargebacked') ? 'true' : 'false',
      purchaseFlag(purchase, 'disputed') ? 'true' : 'false',
      dateIso('subscription_cancelled_at'),
      dateIso('subscription_ended_at'),
      dateIso('subscription_failed_at'),
      nowIso,
      nowIso,
      licenseId
    )
    .run();
}

async function revokeSubscription(
  env: WorkerEnv,
  row: DueSubscriptionRow,
  status: string,
  outcome: string,
  safeReasonCode: string,
  purchase: GumroadPurchase | null
): Promise<void> {
  const nowIso = new Date().toISOString();
  const db = database(env);
  await db
    .prepare(
      'UPDATE public.subscriptions SET status = ?, last_verified_at = ?, next_verification_at = NULL, updated_at = ? WHERE subscription_id = ?'
    )
    .bind(status, nowIso, nowIso, row.subscription_id)
    .run();
  if (purchase) {
    await updateLicenseFromPurchase(env, row.license_id, purchase, nowIso);
  } else {
    await touchLicenseVerified(env, row.license_id, nowIso);
  }
  if (row.entitlement_id) {
    await db
      .prepare(
        "UPDATE public.product_entitlements SET status = 'inactive', ends_at = NULL, updated_at = ? WHERE entitlement_id = ?"
      )
      .bind(nowIso, row.entitlement_id)
      .run();
  }
  await recordLog(env, row.license_id, row.organization_id, outcome, safeReasonCode);
}

export async function reconcileDueSubscriptions(env: WorkerEnv): Promise<ReconcileSummary> {
  const now = new Date();
  const nowIso = now.toISOString();
  const { results } = await database(env)
    .prepare(
      `SELECT s.subscription_id, s.organization_id, s.product_id, s.recurrence, s.paid_through_at,
              l.license_id, l.encrypted_license_key, l.encryption_iv,
              e.entitlement_id, e.ends_at AS entitlement_ends_at, e.product_code
       FROM public.subscriptions s
       INNER JOIN public.licenses l ON l.subscription_id = s.subscription_id
       LEFT JOIN public.product_entitlements e ON e.source_subscription_id = s.subscription_id
       WHERE s.status = 'active' AND s.paid_through_at IS NOT NULL AND s.paid_through_at <= ?
       ORDER BY s.paid_through_at ASC
       LIMIT 100`
    )
    .bind(nowIso)
    .all<DueSubscriptionRow>();

  const summary: ReconcileSummary = { checked: 0, extended: 0, revoked: 0, errors: 0 };

  for (const row of results) {
    summary.checked += 1;
    try {
      let licenseKey: string;
      try {
        licenseKey = await decryptSecret(
          row.encrypted_license_key,
          row.encryption_iv,
          env.TOKEN_ENCRYPTION_KEY
        );
      } catch {
        summary.errors += 1;
        await recordLog(env, row.license_id, row.organization_id, 'transient_error', 'license_decrypt_failed');
        continue;
      }

      const outcome = await verifyLicenseKey(env, row.product_id, licenseKey);

      if (outcome.kind === 'transient') {
        summary.errors += 1;
        await recordLog(env, row.license_id, row.organization_id, 'transient_error', 'gumroad_unavailable');
        continue;
      }

      if (outcome.kind === 'invalid') {
        await revokeSubscription(env, row, 'expired', 'invalid', 'license_verify_failed', null);
        summary.revoked += 1;
        continue;
      }

      const purchase = outcome.purchase;
      const revocation = purchaseRevocation(purchase);
      if (revocation) {
        await revokeSubscription(env, row, revocation.status, revocation.outcome, 'purchase_revoked', purchase);
        summary.revoked += 1;
        continue;
      }

      if (parsePurchaseDate(purchase.subscription_ended_at)) {
        await revokeSubscription(env, row, 'expired', 'invalid', 'subscription_ended', purchase);
        summary.revoked += 1;
        continue;
      }

      if (parsePurchaseDate(purchase.subscription_cancelled_at)) {
        await revokeSubscription(env, row, 'expired', 'invalid', 'subscription_cancelled', purchase);
        summary.revoked += 1;
        continue;
      }

      const recurrence = row.recurrence === 'yearly' || row.product_code === 'yearly' ? 'yearly' : 'monthly';
      const currentEnds =
        parsePurchaseDate(row.entitlement_ends_at) || parsePurchaseDate(row.paid_through_at) || now;
      let newEnds = addDays(currentEnds, periodDays(recurrence));
      let guard = 0;
      while (newEnds.getTime() <= now.getTime() && guard < 40) {
        newEnds = addDays(newEnds, periodDays(recurrence));
        guard += 1;
      }
      const newEndsIso = newEnds.toISOString();
      const db = database(env);
      await db
        .prepare(
          'UPDATE public.subscriptions SET paid_through_at = ?, last_verified_at = ?, next_verification_at = ?, updated_at = ? WHERE subscription_id = ?'
        )
        .bind(newEndsIso, nowIso, newEndsIso, nowIso, row.subscription_id)
        .run();
      if (row.entitlement_id) {
        await db
          .prepare(
            "UPDATE public.product_entitlements SET status = 'active', ends_at = ?, updated_at = ? WHERE entitlement_id = ?"
          )
          .bind(newEndsIso, nowIso, row.entitlement_id)
          .run();
      }
      await updateLicenseFromPurchase(env, row.license_id, purchase, nowIso);
      await recordLog(env, row.license_id, row.organization_id, 'valid', 'reconcile_extended');
      summary.extended += 1;
    } catch {
      summary.errors += 1;
    }
  }

  return summary;
}

export async function handleBillingReconcile(
  request: Request,
  env: WorkerEnv
): Promise<Response> {
  void request;
  const cronSecret = (env.CRON_SECRET || '').trim();
  if (!cronSecret || !(env.TOKEN_ENCRYPTION_KEY || '').trim()) {
    return Response.json(
      { error: 'Billing reconciliation is not configured.', code: 'BILLING_CONFIG_MISSING' },
      { status: 503 }
    );
  }

  const authorization = request.headers.get('Authorization') || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  const provided = match?.[1]?.trim() || '';
  if (!provided || !constantTimeEqual(provided, cronSecret)) {
    return Response.json({ error: 'Unauthorized.', code: 'CRON_UNAUTHORIZED' }, { status: 401 });
  }

  if (reconcileInProgress) {
    return Response.json(
      { error: 'Billing reconciliation is already in progress.', code: 'RECONCILE_IN_PROGRESS' },
      { status: 409 }
    );
  }

  reconcileInProgress = true;
  try {
    const summary = await reconcileDueSubscriptions(env);
    return Response.json(summary);
  } catch {
    return Response.json(
      { error: 'Billing reconciliation failed.', code: 'RECONCILE_FAILED' },
      { status: 503 }
    );
  } finally {
    reconcileInProgress = false;
  }
}
