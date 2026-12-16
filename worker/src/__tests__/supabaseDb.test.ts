import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInMemoryMockD1, createTestEnv } from './testHelpers';
import { database } from '../services/supabaseDb';
import { WorkerEnv } from '../types';

function env(): WorkerEnv {
  return createTestEnv(createInMemoryMockD1().db, {
    SUPABASE_URL: 'https://project-ref.supabase.co',
    SUPABASE_SECRET_KEY: 'sb_secret_admin_key',
  });
}

describe('Supabase D1 adapter', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends rewritten SQL and parameters to the guarded RPC', async () => {
    const fetchMock = vi.fn(async () => Response.json([{ project_id: 'prj_1' }]));
    vi.stubGlobal('fetch', fetchMock);

    const rows = await database(env()).prepare(
      'SELECT * FROM projects WHERE org_id = ? AND status = ?'
    ).bind('org_1', 'active').all() as unknown as { results: Array<{ project_id: string }> };

    expect(rows.results).toEqual([{ project_id: 'prj_1' }]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://project-ref.supabase.co/rest/v1/rpc/builly_execute_sql');
    const body = JSON.parse(String(init.body)) as { p_query: string; p_params: string[] };
    expect(body.p_query).toBe('SELECT * FROM projects WHERE org_id = $1 AND status = $2');
    expect(body.p_params).toEqual(['org_1', 'active']);
    const headers = new Headers(init.headers);
    expect(headers.get('apikey')).toBe('sb_secret_admin_key');
    expect(headers.get('Authorization')).toBe('Bearer sb_secret_admin_key');
  });

  it('rewrites SQLite-only insert syntax for Postgres', async () => {
    const fetchMock = vi.fn(async () => Response.json({ rowCount: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = database(env());

    await db.prepare('INSERT OR IGNORE INTO sites (site_id, site_slug) VALUES (?, ?)')
      .bind('site_1', 'home').run();
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)))
      .toMatchObject({ p_query: expect.stringMatching(/INSERT INTO .* ON CONFLICT DO NOTHING$/) });

    await db.prepare('INSERT OR REPLACE INTO form_submission_idempotency (idempotency_key, status) VALUES (?, ?)')
      .bind('key_1', 'pending').run();
    expect(JSON.parse(String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body)))
      .toMatchObject({
        p_query: expect.stringContaining(
          'ON CONFLICT DO UPDATE SET idempotency_key = excluded.idempotency_key, status = excluded.status'
        ),
      });
  });

  it('treats PRAGMA statements as local no-ops', async () => {
    const fetchMock = vi.fn(async () => Response.json({ rowCount: 0 }));
    vi.stubGlobal('fetch', fetchMock);
    await database(env()).prepare('PRAGMA foreign_keys = ON').run();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('runs batch statements sequentially through the RPC', async () => {
    const fetchMock = vi.fn(async () => Response.json({ rowCount: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    const db = database(env());
    const results = await db.batch([
      db.prepare('DELETE FROM sites WHERE site_id = ?').bind('site_1'),
      db.prepare('DELETE FROM projects WHERE project_id = ?').bind('prj_1'),
    ]);
    expect(results).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the injected D1 mock when the adapter test seam is disabled', async () => {
    const original = createTestEnv(createInMemoryMockD1().db);
    const withFlag = { ...original, SUPABASE_DB_ADAPTER: false } as WorkerEnv;
    expect(database(withFlag)).toBe(original.DB);
  });
});
