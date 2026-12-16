import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  handleBackupCodeCount,
  handleBackupCodePasswordReset,
  handleRotateBackupCodes,
} from '../routes/backupCodes';
import { WorkerEnv } from '../types';

const SUPABASE_USER_ID = '8c243c71-987f-448e-8051-4c60e273ff3b';

function env(): WorkerEnv {
  const statement = {
    bind() { return this; },
    async first() { return { attempts: 1 }; },
  };
  return {
    DB: { prepare: () => statement } as any,
    SUPABASE_URL: 'https://project-ref.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    SUPABASE_SECRET_KEY: 'sb_secret_test',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-jwt',
    SUPABASE_DB_ADAPTER: false,
    BACKUP_CODE_PEPPER: 'test-only-backup-code-pepper',
  } as WorkerEnv;
}

afterEach(() => vi.unstubAllGlobals());

describe('Supabase backup-code recovery', () => {
  it('counts unused codes only for the verified Supabase user', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: SUPABASE_USER_ID, email: 'user@example.com' }))
      .mockResolvedValueOnce(Response.json(7));
    vi.stubGlobal('fetch', fetchMock);

    const response = await handleBackupCodeCount(
      new Request('https://worker.example/api/auth/backup-codes', {
        headers: { Authorization: 'Bearer valid-access-token' },
      }),
      env()
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ remaining: 7, total: 10 });
    expect(fetchMock.mock.calls[0][0]).toBe('https://project-ref.supabase.co/auth/v1/user');
    expect(fetchMock.mock.calls[1][0]).toBe('https://project-ref.supabase.co/rest/v1/rpc/count_account_backup_codes');
  });

  it('creates ten codes and returns the requested user-id filename only after secure rotation', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: SUPABASE_USER_ID }))
      .mockResolvedValueOnce(Response.json(10));
    vi.stubGlobal('fetch', fetchMock);

    const response = await handleRotateBackupCodes(
      new Request('https://worker.example/api/auth/backup-codes', {
        method: 'POST',
        headers: { Authorization: 'Bearer valid-access-token' },
      }),
      env()
    );
    const body = await response.json() as { userId: string; codes: string[]; filename: string };

    expect(response.status).toBe(200);
    expect(body.userId).toBe(SUPABASE_USER_ID);
    expect(body.codes).toHaveLength(10);
    expect(body.filename).toBe(`builly-backup-code-${SUPABASE_USER_ID}.txt`);
    expect(new Set(body.codes).size).toBe(10);
    const rpcBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(rpcBody.p_code_hashes).toHaveLength(10);
    expect(rpcBody.p_code_hashes).not.toContain(body.codes[0]);
  });

  it('consumes a valid code, updates the password with the Supabase Admin API, and finalizes once', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(SUPABASE_USER_ID))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(Response.json(true));
    vi.stubGlobal('fetch', fetchMock);

    const response = await handleBackupCodePasswordReset(
      new Request('https://worker.example/api/auth/backup-codes/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.10' },
        body: JSON.stringify({ backupCode: 'A1B2-C3D4-E5F6-7890-ABCD-1234-5678-9ABC', newPassword: 'correct horse battery staple 42!' }),
      }),
      env()
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
    expect(fetchMock.mock.calls[0][0]).toContain('/rpc/reserve_account_backup_code');
    expect(fetchMock.mock.calls[1][0]).toBe(`https://project-ref.supabase.co/auth/v1/admin/users/${SUPABASE_USER_ID}`);
    expect(fetchMock.mock.calls[1][1]?.method).toBe('PUT');
    expect(fetchMock.mock.calls[2][0]).toContain('/rpc/finish_account_backup_code_recovery');
    for (const [, init] of fetchMock.mock.calls) {
      const headers = new Headers(init?.headers);
      expect(headers.get('apikey')).toBe('sb_secret_test');
      expect(headers.get('Authorization')).toBe('Bearer test-service-role-jwt');
    }
  });

  it('does not call Supabase for malformed or weak recovery input', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = await handleBackupCodePasswordReset(
      new Request('https://worker.example/api/auth/backup-codes/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.11' },
        body: JSON.stringify({ backupCode: 'bad', newPassword: 'short' }),
      }),
      env()
    );
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rate limits reset attempts before any Supabase recovery operation', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const limitedEnv = {
      ...env(),
      DB: {
        prepare: () => ({
          bind() { return this; },
          async first() { return { attempts: 6 }; },
        }),
      } as any,
    };
    const response = await handleBackupCodePasswordReset(
      new Request('https://worker.example/api/auth/backup-codes/reset', { method: 'POST' }),
      limitedEnv
    );
    expect(response.status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
