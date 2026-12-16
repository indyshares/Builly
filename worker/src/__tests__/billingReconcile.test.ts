import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleBillingReconcile } from '../routes/billingReconcile';
import { encryptSecret } from '../security/encryption';
import { WorkerEnv } from '../types';

const ENCRYPTION_KEY = btoa('0123456789abcdef0123456789abcdef');
const LICENSE_KEY = 'AAAA-BBBB-CCCC-DDDD';
const CRON_SECRET = 'test-cron-secret';
const DAY_MS = 86_400_000;

type Row = Record<string, unknown>;

function createFakeDb() {
  const store: Record<string, Row[]> = {
    subscriptions: [],
    licenses: [],
    product_entitlements: [],
    license_verification_logs: [],
  };

  function applyInsert(sql: string, params: unknown[]): void {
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
    store[table]?.push(row);
  }

  function applyUpdate(sql: string, params: unknown[]): void {
    const match = /UPDATE public\.(\w+)\s+SET\s+(.+?)\s+WHERE\s+(\w+)\s*=\s*\?/is.exec(sql);
    if (!match) return;
    const table = match[1].toLowerCase();
    const whereColumn = match[3];
    const whereValue = params[params.length - 1];
    const row = store[table]?.find((item) => item[whereColumn] === whereValue);
    if (!row) return;
    const assignments = match[2].split(',').map((part) => part.trim()).filter(Boolean);
    let paramIndex = 0;
    for (const assignment of assignments) {
      const eq = assignment.indexOf('=');
      const column = assignment.slice(0, eq).trim();
      const value = assignment.slice(eq + 1).trim();
      if (value === '?') {
        row[column] = params[paramIndex] ?? null;
        paramIndex += 1;
      } else if (value === 'NULL') {
        row[column] = null;
      } else if (value.startsWith("'")) {
        row[column] = value.replace(/^'|'$/g, '');
      }
    }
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
          return null;
        },
        async all<T>(): Promise<{ results: T[]; success: true }> {
          if (sql.includes('FROM public.subscriptions s')) {
            const nowMs = new Date(String(params[0])).getTime();
            const joined: Row[] = [];
            for (const sub of store.subscriptions) {
              if (sub.status !== 'active' || !sub.paid_through_at) continue;
              if (new Date(String(sub.paid_through_at)).getTime() > nowMs) continue;
              const license = store.licenses.find((item) => item.subscription_id === sub.subscription_id);
              if (!license) continue;
              const entitlement = store.product_entitlements.find(
                (item) => item.source_subscription_id === sub.subscription_id
              );
              joined.push({
                subscription_id: sub.subscription_id,
                organization_id: sub.organization_id,
                product_id: sub.product_id,
                recurrence: sub.recurrence,
                paid_through_at: sub.paid_through_at,
                license_id: license.license_id,
                encrypted_license_key: license.encrypted_license_key,
                encryption_iv: license.encryption_iv,
                entitlement_id: entitlement?.entitlement_id ?? null,
                entitlement_ends_at: entitlement?.ends_at ?? null,
                product_code: entitlement?.product_code ?? null,
              });
            }
            joined.sort((a, b) => String(a.paid_through_at).localeCompare(String(b.paid_through_at)));
            return { results: joined.slice(0, 100) as T[], success: true };
          }
          return { results: [], success: true };
        },
        async run(): Promise<{ success: true; changes: number }> {
          if (/^\s*UPDATE\b/i.test(sql)) applyUpdate(sql, params);
          else applyInsert(sql, params);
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
    SUPABASE_DB_ADAPTER: false,
    CRON_SECRET,
    ...overrides,
  } as WorkerEnv;
}

async function seedDueSubscription(store: Record<string, Row[]>, paidThroughIso: string): Promise<void> {
  const encrypted = await encryptSecret(LICENSE_KEY, ENCRYPTION_KEY);
  store.subscriptions.push({
    subscription_id: 'sub-1',
    organization_id: 'org-1',
    provider: 'gumroad',
    product_id: 'prod_monthly_1',
    recurrence: 'monthly',
    status: 'active',
    paid_through_at: paidThroughIso,
    last_verified_at: paidThroughIso,
    next_verification_at: paidThroughIso,
  });
  store.licenses.push({
    license_id: 'lic-1',
    subscription_id: 'sub-1',
    license_fingerprint: 'fingerprint-1',
    encrypted_license_key: encrypted.ciphertext,
    encryption_iv: encrypted.iv,
    recurrence: 'monthly',
    refunded: 'false',
    chargebacked: 'false',
    disputed: 'false',
  });
  store.product_entitlements.push({
    entitlement_id: 'ent-1',
    organization_id: 'org-1',
    product_code: 'monthly',
    status: 'active',
    source_subscription_id: 'sub-1',
    starts_at: paidThroughIso,
    ends_at: paidThroughIso,
  });
}

function purchase(overrides: Row = {}): Row {
  return {
    id: 'sale_123',
    product_id: 'prod_monthly_1',
    created_at: new Date(Date.now() - 31 * DAY_MS).toISOString(),
    refunded: false,
    chargebacked: false,
    disputed: false,
    subscription_id: 'sub_gumroad_1',
    subscription_cancelled_at: null,
    subscription_ended_at: null,
    subscription_failed_at: null,
    ...overrides,
  };
}

function stubGumroad(handler: () => Response | Promise<Response>) {
  const fetchMock = vi.fn(async () => handler());
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function reconcileRequest(authorization?: string): Request {
  return new Request('https://worker.example/api/internal/billing/reconcile', {
    method: 'POST',
    headers: authorization ? { Authorization: authorization } : {},
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('handleBillingReconcile auth', () => {
  it('rejects missing and wrong CRON_SECRET without calling Gumroad', async () => {
    const { db } = createFakeDb();
    const fetchMock = stubGumroad(() => Response.json({ success: true, purchase: purchase() }));

    const missing = await handleBillingReconcile(reconcileRequest(), env(db));
    expect(missing.status).toBe(401);
    const wrong = await handleBillingReconcile(reconcileRequest('Bearer wrong-secret'), env(db));
    expect(wrong.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 503 when CRON_SECRET is not configured', async () => {
    const { db } = createFakeDb();
    const response = await handleBillingReconcile(
      reconcileRequest(`Bearer ${CRON_SECRET}`),
      env(db, { CRON_SECRET: '' })
    );
    expect(response.status).toBe(503);
  });
});

describe('reconcileDueSubscriptions behaviour', () => {
  it('extends an expired-but-still-active Gumroad subscription by one period', async () => {
    const { db, store } = createFakeDb();
    const paidThrough = new Date(Date.now() - DAY_MS).toISOString();
    await seedDueSubscription(store, paidThrough);
    stubGumroad(() => Response.json({ success: true, purchase: purchase() }));

    const response = await handleBillingReconcile(reconcileRequest(`Bearer ${CRON_SECRET}`), env(db));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ checked: 1, extended: 1, revoked: 0, errors: 0 });

    const sub = store.subscriptions[0];
    expect(sub.status).toBe('active');
    expect(new Date(String(sub.paid_through_at)).getTime() - new Date(paidThrough).getTime()).toBe(30 * DAY_MS);
    const entitlement = store.product_entitlements[0];
    expect(entitlement.status).toBe('active');
    expect(entitlement.ends_at).toBe(sub.paid_through_at);
    expect(store.license_verification_logs[0]).toMatchObject({ outcome: 'valid', safe_reason_code: 'reconcile_extended' });
  });

  it('revokes immediately when Gumroad reports the subscription cancelled', async () => {
    const { db, store } = createFakeDb();
    await seedDueSubscription(store, new Date(Date.now() - DAY_MS).toISOString());
    const cancelledAt = new Date(Date.now() - 2 * DAY_MS).toISOString();
    stubGumroad(() =>
      Response.json({ success: true, purchase: purchase({ subscription_cancelled_at: cancelledAt }) })
    );

    const response = await handleBillingReconcile(reconcileRequest(`Bearer ${CRON_SECRET}`), env(db));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ checked: 1, extended: 0, revoked: 1, errors: 0 });
    expect(store.subscriptions[0].status).toBe('expired');
    expect(store.product_entitlements[0]).toMatchObject({ status: 'inactive', ends_at: null });
    expect(store.licenses[0].cancellation_requested_at).toBe(cancelledAt);
    expect(store.license_verification_logs[0]).toMatchObject({
      outcome: 'invalid',
      safe_reason_code: 'subscription_cancelled',
    });
  });

  it('revokes with refunded status when the purchase was refunded', async () => {
    const { db, store } = createFakeDb();
    await seedDueSubscription(store, new Date(Date.now() - DAY_MS).toISOString());
    stubGumroad(() => Response.json({ success: true, purchase: purchase({ refunded: true }) }));

    const response = await handleBillingReconcile(reconcileRequest(`Bearer ${CRON_SECRET}`), env(db));
    expect(await response.json()).toMatchObject({ revoked: 1 });
    expect(store.subscriptions[0].status).toBe('refunded');
    expect(store.licenses[0].refunded).toBe('true');
    expect(store.license_verification_logs[0]).toMatchObject({ outcome: 'refunded' });
  });

  it('revokes when Gumroad no longer verifies the license', async () => {
    const { db, store } = createFakeDb();
    await seedDueSubscription(store, new Date(Date.now() - DAY_MS).toISOString());
    stubGumroad(() => Response.json({ success: false, message: 'nope' }, { status: 404 }));

    const response = await handleBillingReconcile(reconcileRequest(`Bearer ${CRON_SECRET}`), env(db));
    expect(await response.json()).toMatchObject({ revoked: 1, errors: 0 });
    expect(store.subscriptions[0].status).toBe('expired');
    expect(store.license_verification_logs[0]).toMatchObject({
      outcome: 'invalid',
      safe_reason_code: 'license_verify_failed',
    });
  });

  it('preserves access on transient Gumroad errors', async () => {
    const { db, store } = createFakeDb();
    const paidThrough = new Date(Date.now() - DAY_MS).toISOString();
    await seedDueSubscription(store, paidThrough);
    stubGumroad(() => {
      throw new Error('network down');
    });

    const response = await handleBillingReconcile(reconcileRequest(`Bearer ${CRON_SECRET}`), env(db));
    expect(await response.json()).toMatchObject({ checked: 1, extended: 0, revoked: 0, errors: 1 });
    expect(store.subscriptions[0]).toMatchObject({ status: 'active', paid_through_at: paidThrough });
    expect(store.license_verification_logs[0]).toMatchObject({ outcome: 'transient_error' });
  });

  it('does nothing when no subscription is due', async () => {
    const { db, store } = createFakeDb();
    await seedDueSubscription(store, new Date(Date.now() + DAY_MS).toISOString());
    const fetchMock = stubGumroad(() => Response.json({ success: true, purchase: purchase() }));

    const response = await handleBillingReconcile(reconcileRequest(`Bearer ${CRON_SECRET}`), env(db));
    expect(await response.json()).toMatchObject({ checked: 0, extended: 0, revoked: 0, errors: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
