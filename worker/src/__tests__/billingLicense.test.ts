import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleBillingLicenseSubmit, handleBillingStatus } from '../routes/billing';
import { decryptSecret } from '../security/encryption';
import { licenseFingerprint } from '../services/gumroadBilling';
import { WorkerEnv } from '../types';

const USER_ID = '8c243c71-987f-448e-8051-4c60e273ff3b';
const OTHER_ORG_ID = '11111111-2222-4333-8444-555555555555';
const ENCRYPTION_KEY = btoa('0123456789abcdef0123456789abcdef');
const LICENSE_KEY = 'AAAA-BBBB-CCCC-DDDD';

type Row = Record<string, unknown>;

function createFakeDb() {
  const store: Record<string, Row[]> = {
    organizations: [],
    organization_members: [],
    subscriptions: [],
    licenses: [],
    product_entitlements: [],
    license_verification_logs: [],
  };

  function insertRow(sql: string, params: unknown[]): void {
    const match = /INSERT INTO public\.(\w+) \(([^)]+)\)/i.exec(sql);
    if (!match) return;
    const table = match[1].toLowerCase();
    const columns = match[2].split(',').map((column) => column.trim());
    const valuesMatch = /VALUES \(([^)]+)\)/i.exec(sql);
    const tokens = valuesMatch ? valuesMatch[1].split(',').map((token) => token.trim()) : [];
    const row: Row = {};
    let paramIndex = 0;
    columns.forEach((column, index) => {
      const token = tokens[index];
      if (token === '?') {
        row[column] = params[paramIndex] ?? null;
        paramIndex += 1;
      } else if (token && token.startsWith("'")) {
        row[column] = token.replace(/^'|'$/g, '');
      } else {
        row[column] = params[paramIndex] ?? null;
        paramIndex += 1;
      }
    });
    const rows = store[table];
    if (!rows) return;
    if (table === 'product_entitlements') {
      const existingIndex = rows.findIndex(
        (item) => item.organization_id === row.organization_id && item.product_code === row.product_code
      );
      if (existingIndex >= 0) {
        rows[existingIndex] = { ...rows[existingIndex], ...row };
        return;
      }
    }
    rows.push(row);
  }

  const db = {
    prepare(sql: string) {
      let params: unknown[] = [];
      const statement = {
        bind(...values: unknown[]) {
          params = values;
          return statement;
        },
        async first<T>(): Promise<T | null> {
          if (sql.includes('FROM public.organizations WHERE owner_user_id')) {
            const row = store.organizations.find((item) => item.owner_user_id === params[0]);
            return (row as T) ?? null;
          }
          if (sql.includes('FROM public.licenses l')) {
            const license = store.licenses.find((item) => item.license_fingerprint === params[0]);
            if (!license) return null;
            const subscription = store.subscriptions.find(
              (item) => item.subscription_id === license.subscription_id
            );
            return {
              license_id: license.license_id,
              subscription_id: license.subscription_id,
              subscription_organization_id: subscription?.organization_id,
              subscription_status: subscription?.status,
              paid_through_at: subscription?.paid_through_at,
              license_recurrence: license.recurrence,
            } as T;
          }
          if (sql.includes('FROM public.product_entitlements WHERE source_subscription_id')) {
            const row = store.product_entitlements.find(
              (item) => item.source_subscription_id === params[0]
            );
            return (row as T) ?? null;
          }
          return null;
        },
        async all<T>(): Promise<{ results: T[]; success: true }> {
          if (sql.includes('FROM public.product_entitlements WHERE organization_id')) {
            const rows = store.product_entitlements
              .filter((item) => item.organization_id === params[0])
              .sort((a, b) => String(b.ends_at || '').localeCompare(String(a.ends_at || '')));
            return { results: rows as T[], success: true };
          }
          return { results: [], success: true };
        },
        async run(): Promise<{ success: true; changes: number }> {
          insertRow(sql, params);
          return { success: true, changes: 1 };
        },
      };
      return statement;
    },
  };

  return { db, store };
}

function env(db: unknown, overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    DB: db as any,
    GOOGLE_OAUTH_CLIENT_ID: '',
    GOOGLE_OAUTH_CLIENT_SECRET: '',
    GOOGLE_OAUTH_REDIRECT_URI: '',
    TOKEN_ENCRYPTION_KEY: ENCRYPTION_KEY,
    SUPABASE_URL: 'https://project-ref.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    SUPABASE_SECRET_KEY: 'sb_secret_test',
    SUPABASE_DB_ADAPTER: false,
    GUMROAD_PRODUCT_ID_MONTHLY: 'prod_monthly_1',
    GUMROAD_PRODUCT_ID_YEARLY: 'prod_yearly_1',
    GUMROAD_MONTHLY_CHECKOUT_URL: 'https://indyshares.gumroad.com/l/monthly',
    GUMROAD_YEARLY_CHECKOUT_URL: 'https://indyshares.gumroad.com/l/yearly',
    ...overrides,
  } as WorkerEnv;
}

function purchase(overrides: Row = {}): Row {
  return {
    id: 'sale_123',
    product_id: 'prod_monthly_1',
    created_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    refunded: false,
    chargebacked: false,
    disputed: false,
    subscription_id: 'sub_123',
    subscription_cancelled_at: null,
    subscription_ended_at: null,
    subscription_failed_at: null,
    ...overrides,
  };
}

function stubFetch(gumroad: (form: URLSearchParams) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('api.gumroad.com')) {
      const form = new URLSearchParams(String(init?.body || ''));
      return gumroad(form);
    }
    return Response.json({ id: USER_ID, email: 'alice@example.com', identities: [] });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function submitRequest(body: Row = { licenseKey: LICENSE_KEY }): Request {
  return new Request('https://worker.example/api/billing/license', {
    method: 'POST',
    headers: { Authorization: 'Bearer valid-access-token', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('handleBillingLicenseSubmit', () => {
  it('activates a verified monthly license and stores an encrypted key', async () => {
    const { db, store } = createFakeDb();
    const createdAt = new Date(Date.now() - 2 * 86_400_000).toISOString();
    stubFetch((form) =>
      form.get('product_id') === 'prod_monthly_1'
        ? Response.json({ success: true, uses: 1, purchase: purchase({ created_at: createdAt }) })
        : Response.json({ success: false, message: 'That license does not exist for the provided product.' }, { status: 404 })
    );

    const response = await handleBillingLicenseSubmit(submitRequest(), env(db));
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.status).toBe('active');
    expect(body.recurrence).toBe('monthly');
    expect(body.remainingDays).toBe(28);
    expect(body.endsAt).toBe(new Date(new Date(createdAt).getTime() + 30 * 86_400_000).toISOString());

    expect(store.organizations).toHaveLength(1);
    expect(store.subscriptions).toHaveLength(1);
    expect(store.subscriptions[0]).toMatchObject({ provider: 'gumroad', status: 'active', recurrence: 'monthly' });
    expect(store.licenses).toHaveLength(1);
    const license = store.licenses[0];
    expect(String(license.license_fingerprint)).toHaveLength(64);
    expect(license.encrypted_license_key).not.toBe(LICENSE_KEY);
    const decrypted = await decryptSecret(
      String(license.encrypted_license_key),
      String(license.encryption_iv),
      ENCRYPTION_KEY
    );
    expect(decrypted).toBe(LICENSE_KEY);
    expect(store.product_entitlements).toHaveLength(1);
    expect(store.product_entitlements[0]).toMatchObject({ product_code: 'monthly', status: 'active' });
    expect(store.license_verification_logs).toHaveLength(1);
    expect(store.license_verification_logs[0]).toMatchObject({ outcome: 'valid', provider: 'gumroad' });
  });

  it('rejects an unknown license without writing rows', async () => {
    const { db, store } = createFakeDb();
    stubFetch(() => Response.json({ success: false, message: 'nope' }, { status: 404 }));

    const response = await handleBillingLicenseSubmit(submitRequest(), env(db));
    expect(response.status).toBe(422);
    expect(((await response.json()) as any).code).toBe('LICENSE_INVALID');
    expect(store.organizations).toHaveLength(0);
    expect(store.subscriptions).toHaveLength(0);
    expect(store.licenses).toHaveLength(0);
  });

  it('returns 503 when Gumroad is unreachable', async () => {
    const { db, store } = createFakeDb();
    stubFetch(() => {
      throw new Error('network down');
    });

    const response = await handleBillingLicenseSubmit(submitRequest(), env(db));
    expect(response.status).toBe(503);
    expect(((await response.json()) as any).code).toBe('BILLING_VERIFICATION_UNAVAILABLE');
    expect(store.licenses).toHaveLength(0);
  });

  it('rejects a refunded purchase', async () => {
    const { db, store } = createFakeDb();
    stubFetch((form) =>
      form.get('product_id') === 'prod_monthly_1'
        ? Response.json({ success: true, purchase: purchase({ refunded: true }) })
        : Response.json({ success: false }, { status: 404 })
    );

    const response = await handleBillingLicenseSubmit(submitRequest(), env(db));
    expect(response.status).toBe(422);
    expect(((await response.json()) as any).code).toBe('LICENSE_REVOKED');
    expect(store.licenses).toHaveLength(0);
  });

  it('is idempotent when the same account submits the same key again', async () => {
    const { db, store } = createFakeDb();
    stubFetch((form) =>
      form.get('product_id') === 'prod_monthly_1'
        ? Response.json({ success: true, purchase: purchase() })
        : Response.json({ success: false }, { status: 404 })
    );

    const first = await handleBillingLicenseSubmit(submitRequest(), env(db));
    expect(first.status).toBe(200);
    const second = await handleBillingLicenseSubmit(submitRequest(), env(db));
    expect(second.status).toBe(200);
    expect(((await second.json()) as any).reused).toBe(true);
    expect(store.subscriptions).toHaveLength(1);
    expect(store.licenses).toHaveLength(1);
    expect(store.product_entitlements).toHaveLength(1);
  });

  it('rejects a key already bound to another organization', async () => {
    const { db, store } = createFakeDb();
    store.subscriptions.push({
      subscription_id: 'sub-existing',
      organization_id: OTHER_ORG_ID,
      status: 'active',
    });
    store.licenses.push({
      license_id: 'lic-existing',
      subscription_id: 'sub-existing',
      license_fingerprint: await licenseFingerprint(LICENSE_KEY),
      recurrence: 'monthly',
    });
    stubFetch((form) =>
      form.get('product_id') === 'prod_monthly_1'
        ? Response.json({ success: true, purchase: purchase() })
        : Response.json({ success: false }, { status: 404 })
    );

    const response = await handleBillingLicenseSubmit(submitRequest(), env(db));
    expect(response.status).toBe(409);
    expect(((await response.json()) as any).code).toBe('LICENSE_ALREADY_BOUND');
    expect(store.subscriptions).toHaveLength(1);
  });

  it('requires a session', async () => {
    const { db } = createFakeDb();
    const response = await handleBillingLicenseSubmit(
      new Request('https://worker.example/api/billing/license', {
        method: 'POST',
        body: JSON.stringify({ licenseKey: LICENSE_KEY }),
      }),
      env(db)
    );
    expect(response.status).toBe(401);
  });
});

describe('handleBillingStatus', () => {
  it('returns the active entitlement for the verified user', async () => {
    const { db, store } = createFakeDb();
    const endsAt = new Date(Date.now() + 10 * 86_400_000).toISOString();
    store.organizations.push({ organization_id: 'org-1', owner_user_id: USER_ID });
    store.product_entitlements.push({
      organization_id: 'org-1',
      product_code: 'yearly',
      status: 'active',
      starts_at: new Date().toISOString(),
      ends_at: endsAt,
      source_subscription_id: 'sub-1',
    });
    stubFetch(() => Response.json({ success: false }, { status: 404 }));

    const response = await handleBillingStatus(
      new Request('https://worker.example/api/billing/status', {
        headers: { Authorization: 'Bearer valid-access-token' },
      }),
      env(db)
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.status).toBe('active');
    expect(body.recurrence).toBe('yearly');
    expect(body.remainingDays).toBe(10);
  });

  it('returns inactive when the user has no organization yet', async () => {
    const { db } = createFakeDb();
    stubFetch(() => Response.json({ success: false }, { status: 404 }));

    const response = await handleBillingStatus(
      new Request('https://worker.example/api/billing/status', {
        headers: { Authorization: 'Bearer valid-access-token' },
      }),
      env(db)
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as any).status).toBe('inactive');
  });
});
