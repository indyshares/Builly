import { buildConsoleApiUrl } from '../../config/apiConfig';
import { supabase } from '../identity/supabaseClient';

export interface BillingProduct {
  productCode: 'monthly' | 'yearly';
  productId: string;
  recurrence: 'monthly' | 'yearly';
  checkoutUrl: string;
  label: string;
  priceCents: number;
  currency: 'THB';
}

export interface BillingEntitlementView {
  productCode: string;
  status: string;
  startsAt: string | null;
  endsAt: string | null;
  remainingDays: number;
}

export interface BillingStatusView {
  status: string;
  recurrence: string | null;
  endsAt: string | null;
  remainingDays: number;
  entitlements: BillingEntitlementView[];
}

export interface LicenseActivationResult {
  status: string;
  recurrence: string | null;
  endsAt: string | null;
  remainingDays: number;
  reused?: boolean;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!supabase) throw new Error('Supabase Auth is not configured.');
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) throw new Error('Please sign in again.');
  const response = await fetch(buildConsoleApiUrl(path), {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      Authorization: `Bearer ${data.session.access_token}`,
      ...init.headers,
    },
    credentials: 'include',
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Billing request failed.');
  return payload as T;
}

export async function getBillingProducts(): Promise<BillingProduct[]> {
  const body = await request<{ products: BillingProduct[] }>('/api/billing/products');
  return body.products || [];
}

export function getBillingStatus(): Promise<BillingStatusView> {
  return request<BillingStatusView>('/api/billing/status');
}

export function submitLicenseKey(licenseKey: string, productId?: string): Promise<LicenseActivationResult> {
  return request<LicenseActivationResult>('/api/billing/license', {
    method: 'POST',
    body: JSON.stringify(productId ? { licenseKey, productId } : { licenseKey }),
  });
}
