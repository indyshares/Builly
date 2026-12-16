import { WorkerEnv } from '../types';

export interface BillingProduct {
  productCode: 'monthly' | 'yearly';
  productId: string;
  recurrence: 'monthly' | 'yearly';
  checkoutUrl: string;
  label: string;
  priceCents: number;
  currency: 'THB';
}

function billingProductsFromEnv(env: WorkerEnv): BillingProduct[] {
  const monthlyId = env.GUMROAD_PRODUCT_ID_MONTHLY || '';
  const yearlyId = env.GUMROAD_PRODUCT_ID_YEARLY || '';
  const monthlyUrl = env.GUMROAD_MONTHLY_CHECKOUT_URL || '';
  const yearlyUrl = env.GUMROAD_YEARLY_CHECKOUT_URL || '';
  if (!monthlyId || !yearlyId || !monthlyUrl || !yearlyUrl) return [];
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

export async function handleBillingProducts(
  request: Request,
  env: WorkerEnv
): Promise<Response> {
  void request;
  const products = billingProductsFromEnv(env);
  if (products.length === 0) {
    return Response.json(
      { error: 'Billing product configuration is missing.', code: 'BILLING_CONFIG_MISSING' },
      { status: 503 }
    );
  }
  return Response.json({ products });
}
