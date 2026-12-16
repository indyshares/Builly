import { WorkerEnv } from '../types';

export type BillingRecurrence = 'monthly' | 'yearly';

export interface BillingProduct {
  productCode: BillingRecurrence;
  productId: string;
  recurrence: BillingRecurrence;
  checkoutUrl: string;
  label: string;
  priceCents: number;
  currency: 'THB';
}

export function getBillingProducts(env: WorkerEnv): BillingProduct[] {
  const monthlyId = (env.GUMROAD_PRODUCT_ID_MONTHLY || '').trim();
  const yearlyId = (env.GUMROAD_PRODUCT_ID_YEARLY || '').trim();
  const monthlyUrl = (env.GUMROAD_MONTHLY_CHECKOUT_URL || '').trim();
  const yearlyUrl = (env.GUMROAD_YEARLY_CHECKOUT_URL || '').trim();
  // REPLACE_ME_* values are deploy placeholders from wrangler.toml, not real products.
  const isPlaceholder = (value: string) => !value || value.startsWith('REPLACE_ME');
  if (isPlaceholder(monthlyId) || isPlaceholder(yearlyId) || !monthlyUrl || !yearlyUrl) return [];
  return [
    {
      productCode: 'monthly',
      productId: monthlyId,
      recurrence: 'monthly',
      checkoutUrl: monthlyUrl,
      label: 'Builly Cloud Monthly (THB 59)',
      priceCents: 5900,
      currency: 'THB',
    },
    {
      productCode: 'yearly',
      productId: yearlyId,
      recurrence: 'yearly',
      checkoutUrl: yearlyUrl,
      label: 'Builly Cloud Yearly (THB 649)',
      priceCents: 64900,
      currency: 'THB',
    },
  ];
}

export function periodDays(recurrence: BillingRecurrence): number {
  return recurrence === 'yearly' ? 365 : 30;
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

export function remainingDays(endsAt: Date | null, now: Date = new Date()): number {
  if (!endsAt) return 0;
  const diff = endsAt.getTime() - now.getTime();
  if (diff <= 0) return 0;
  return Math.ceil(diff / 86_400_000);
}

export function parsePurchaseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export interface GumroadPurchase {
  id?: unknown;
  product_id?: unknown;
  created_at?: unknown;
  refunded?: unknown;
  chargebacked?: unknown;
  disputed?: unknown;
  subscription_id?: unknown;
  subscription_cancelled_at?: unknown;
  subscription_ended_at?: unknown;
  subscription_failed_at?: unknown;
  [key: string]: unknown;
}

export type GumroadVerifyOutcome =
  | { kind: 'valid'; purchase: GumroadPurchase }
  | { kind: 'invalid'; reason: string }
  | { kind: 'transient'; reason: string };

export async function verifyLicenseKey(
  env: WorkerEnv,
  productId: string,
  licenseKey: string
): Promise<GumroadVerifyOutcome> {
  const form = new URLSearchParams();
  form.set('product_id', productId);
  form.set('license_key', licenseKey);
  // Verification must not consume license uses (daily reconciliation reuses this).
  form.set('increment_uses_count', 'false');
  const token = (env.GUMROAD_API_TOKEN || '').trim();
  if (token) form.set('access_token', token);

  let response: Response;
  try {
    response = await fetch('https://api.gumroad.com/v2/licenses/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return { kind: 'transient', reason: 'gumroad_unreachable' };
  }

  let body: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = await response.json();
    if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
  } catch {
    body = null;
  }

  if (!body) {
    return response.status >= 500
      ? { kind: 'transient', reason: 'gumroad_bad_response' }
      : { kind: 'invalid', reason: 'gumroad_bad_response' };
  }

  if (body.success !== true) {
    if (response.status >= 500) return { kind: 'transient', reason: 'gumroad_server_error' };
    return { kind: 'invalid', reason: 'license_not_found_for_product' };
  }

  const purchase = body.purchase;
  if (!purchase || typeof purchase !== 'object') {
    return { kind: 'invalid', reason: 'purchase_missing' };
  }
  const purchaseRecord = purchase as GumroadPurchase;
  if (typeof purchaseRecord.product_id === 'string' && purchaseRecord.product_id !== productId) {
    return { kind: 'invalid', reason: 'product_mismatch' };
  }
  return { kind: 'valid', purchase: purchaseRecord };
}

export interface PurchaseRevocation {
  outcome: 'refunded' | 'disputed' | 'chargebacked';
  status: 'refunded' | 'disputed';
}

export function purchaseRevocation(purchase: GumroadPurchase): PurchaseRevocation | null {
  if (purchase.refunded === true) return { outcome: 'refunded', status: 'refunded' };
  if (purchase.chargebacked === true) return { outcome: 'chargebacked', status: 'disputed' };
  if (purchase.disputed === true) return { outcome: 'disputed', status: 'disputed' };
  return null;
}

export function purchaseFlag(purchase: GumroadPurchase, key: string): boolean {
  return purchase[key] === true;
}

const encoder = new TextEncoder();

export async function licenseFingerprint(licenseKey: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(licenseKey.trim()));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
