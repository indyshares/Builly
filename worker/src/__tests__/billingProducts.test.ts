import { describe, expect, it } from 'vitest';
import { handleBillingProducts } from '../routes/billing';
import { WorkerEnv } from '../types';

function env(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    DB: {} as any,
    GOOGLE_OAUTH_CLIENT_ID: '',
    GOOGLE_OAUTH_CLIENT_SECRET: '',
    GOOGLE_OAUTH_REDIRECT_URI: '',
    TOKEN_ENCRYPTION_KEY: '',
    GUMROAD_PRODUCT_ID_MONTHLY: 'prod_monthly_1',
    GUMROAD_PRODUCT_ID_YEARLY: 'prod_yearly_1',
    GUMROAD_MONTHLY_CHECKOUT_URL: 'https://indyshares.gumroad.com/l/builly-packages-monthly',
    GUMROAD_YEARLY_CHECKOUT_URL: 'https://indyshares.gumroad.com/l/builly-packages-yearly',
    ...overrides,
  } as WorkerEnv;
}

describe('handleBillingProducts', () => {
  it('returns the two configured products', async () => {
    const response = await handleBillingProducts(
      new Request('https://worker.example/api/billing/products', { method: 'GET' }),
      env()
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.products).toHaveLength(2);
    expect(body.products[0]).toMatchObject({
      productCode: 'monthly',
      productId: 'prod_monthly_1',
      recurrence: 'monthly',
      priceCents: 5900,
      currency: 'THB',
    });
    expect(body.products[1]).toMatchObject({
      productCode: 'yearly',
      productId: 'prod_yearly_1',
      recurrence: 'yearly',
      priceCents: 64900,
    });
  });

  it('returns 503 when product configuration is missing', async () => {
    const response = await handleBillingProducts(
      new Request('https://worker.example/api/billing/products', { method: 'GET' }),
      env({
        GUMROAD_PRODUCT_ID_MONTHLY: '',
        GUMROAD_PRODUCT_ID_YEARLY: '',
        GUMROAD_MONTHLY_CHECKOUT_URL: '',
        GUMROAD_YEARLY_CHECKOUT_URL: '',
      })
    );
    expect(response.status).toBe(503);
    const body = (await response.json()) as any;
    expect(body.code).toBe('BILLING_CONFIG_MISSING');
  });

  it('treats REPLACE_ME placeholder product ids as unconfigured', async () => {
    const response = await handleBillingProducts(
      new Request('https://worker.example/api/billing/products', { method: 'GET' }),
      env({ GUMROAD_PRODUCT_ID_MONTHLY: 'REPLACE_ME_MONTHLY', GUMROAD_PRODUCT_ID_YEARLY: 'REPLACE_ME_YEARLY' })
    );
    expect(response.status).toBe(503);
    expect(((await response.json()) as any).code).toBe('BILLING_CONFIG_MISSING');
  });
});
