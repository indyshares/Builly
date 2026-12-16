import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleDataProviderRequest } from '../routes/dataProviders';
import { getAdapter } from '../services/dataProviders/adapters';
import {
  createConnection,
  getActiveConnection,
  readDocuments,
  writeDocument,
} from '../services/dataProviders/gateway';
import { createMemoryDataConnectionRepository } from '../services/dataProviders/repository';
import { createSupabaseDataConnectionRepository } from '../services/dataProviders/repositorySupabase';
import {
  DataConnectionRecord,
  DataProviderError,
  FetchLike,
  ProjectDocument,
} from '../services/dataProviders/types';
import { validateEndpoint, validateProviderConfig } from '../services/dataProviders/validation';
import { requireProjectAccess } from '../services/workspaceHierarchyService';
import { VerifiedSession } from '../types';
import { createInMemoryMockD1, createTestEnv } from './testHelpers';

const alice: VerifiedSession = {
  ownerId: 'user_alice',
  email: 'alice@studio.com',
  accountId: 'user_alice',
  sessionId: 'alice_jwt',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function seedProject(mock: ReturnType<typeof createInMemoryMockD1>, projectId = 'prj_data') {
  const now = new Date().toISOString();
  mock.tables.organizations.push({
    org_id: 'org_data',
    owner_id: alice.ownerId,
    name: 'Data Org',
    org_slug: 'data-org',
    drive_folder_id: '',
    status: 'active',
    created_at: now,
    updated_at: now,
  });
  mock.tables.members.push({
    member_id: 'member_data',
    org_id: 'org_data',
    user_id: alice.ownerId,
    email: alice.email,
    role: 'owner',
    status: 'active',
    created_at: now,
    updated_at: now,
  });
  mock.tables.projects.push({
    project_id: projectId,
    org_id: 'org_data',
    owner_id: alice.ownerId,
    name: 'Data Project',
    project_slug: 'data-project',
    description: '',
    drive_folder_id: '',
    status: 'active',
    created_at: now,
    updated_at: now,
  });
}

function consoleRequest(path: string, init?: RequestInit): Request {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', 'Bearer alice_jwt');
  return new Request(`https://worker.example${path}`, { ...init, headers });
}

describe('data provider validation', () => {
  it('rejects non-replacement and unknown providers', () => {
    expect(() => validateProviderConfig({ provider: 'legacy_drive_sheets', label: 'x' })).toThrowError(
      DataProviderError
    );
    expect(() => validateProviderConfig({ provider: 'mysql' as never, label: 'x' })).toThrowError(
      /Unsupported data provider/
    );
  });

  it('accepts only canonical HTTPS Supabase origins', () => {
    expect(validateEndpoint('https://abc123.supabase.co', 'byo_supabase')).toBe(
      'https://abc123.supabase.co'
    );
    expect(() => validateEndpoint('http://abc123.supabase.co', 'byo_supabase')).toThrowError(
      /HTTPS/
    );
    expect(() => validateEndpoint('https://evil.example.com', 'byo_supabase')).toThrowError(
      /canonical/
    );
  });

  it('rejects private endpoints and embedded credentials for connectors', () => {
    expect(() => validateEndpoint('https://user:pass@connector.example.com', 'byo_connector')).toThrowError(
      /Credentials must not/
    );
    expect(() => validateEndpoint('https://127.0.0.1', 'byo_connector')).toThrowError(/Private/);
    expect(() => validateEndpoint('https://192.168.1.10', 'byo_connector')).toThrowError(/Private/);
    expect(validateEndpoint('https://connector.example.com/builly/', 'byo_connector')).toBe(
      'https://connector.example.com/builly'
    );
  });

  it('requires a connector database and a server-side secret', () => {
    expect(() =>
      validateProviderConfig({
        provider: 'byo_connector',
        label: 'Office server',
        endpointUrl: 'https://connector.example.com',
        secret: 'long-secret-token',
      })
    ).toThrowError(/sqlite or postgres/);
    expect(() =>
      validateProviderConfig({
        provider: 'byo_connector',
        label: 'Office server',
        endpointUrl: 'https://connector.example.com',
        connectorDatabase: 'sqlite',
        secret: 'short',
      })
    ).toThrowError(/at least 8 characters/);
  });
});

describe('data provider gateway', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('encrypts the BYO secret, returns a redacted connection and activates it', async () => {
    const mock = createInMemoryMockD1();
    seedProject(mock);
    const env = createTestEnv(mock.db);
    const repository = createMemoryDataConnectionRepository();
    const fetchMock = vi.fn(async () => jsonResponse([])) as unknown as FetchLike;

    const connection = await createConnection(
      { env, repository, fetchImpl: fetchMock },
      alice,
      'prj_data',
      {
        provider: 'byo_supabase',
        label: 'Studio Supabase',
        endpointUrl: 'https://studio.supabase.co',
        secret: 'sb_secret_very_private_value',
      }
    );

    expect(connection.status).toBe('active');
    expect(JSON.stringify(connection)).not.toContain('sb_secret_very_private_value');
    const credential = await repository.getCredential(connection.connectionId);
    expect(credential?.encryptedSecret).toBeTruthy();
    expect(credential?.encryptedSecret).not.toContain('sb_secret_very_private_value');
    expect(await getActiveConnection({ env, repository }, alice, 'prj_data')).toMatchObject({
      provider: 'byo_supabase',
    });
  });

  it('deactivates the previous provider when a new one is connected', async () => {
    const mock = createInMemoryMockD1();
    seedProject(mock);
    const env = createTestEnv(mock.db);
    const repository = createMemoryDataConnectionRepository();
    const fetchMock = vi.fn(async () => jsonResponse({ ok: true, provider: 'cloudflare', database: 'd1' })) as unknown as FetchLike;

    const first = await createConnection({ env, repository, fetchImpl: fetchMock }, alice, 'prj_data', {
      provider: 'byo_cloudflare',
      label: 'CF Worker',
      endpointUrl: 'https://data.example.workers.dev',
      connectorDatabase: 'postgres',
      secret: 'worker-token-1234',
    });
    const second = await createConnection({ env, repository, fetchImpl: fetchMock }, alice, 'prj_data', {
      provider: 'builly_cloud',
      label: 'Managed',
    });

    expect((await repository.getById(first.connectionId))?.status).toBe('disconnected');
    expect(second.status).toBe('active');
    expect((await repository.getActive('prj_data'))?.connectionId).toBe(second.connectionId);
  });

  it('never falls back to legacy data when no provider is active', async () => {
    const mock = createInMemoryMockD1();
    seedProject(mock);
    const env = createTestEnv(mock.db);
    const fetchMock = vi.fn(async () => jsonResponse([])) as unknown as FetchLike;

    await expect(
      readDocuments({ env, repository: createMemoryDataConnectionRepository(), fetchImpl: fetchMock }, alice, 'prj_data', 'site')
    ).rejects.toMatchObject({ code: 'NO_ACTIVE_CONNECTION' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('writes managed documents with revision checks', async () => {
    const mock = createInMemoryMockD1();
    seedProject(mock);
    const env = createTestEnv(mock.db);
    const repository = createMemoryDataConnectionRepository();
    await createConnection({ env, repository }, alice, 'prj_data', {
      provider: 'builly_cloud',
      label: 'Managed',
    });

    const document: ProjectDocument = {
      projectId: 'prj_data',
      collection: 'site',
      resourceId: 'home',
      revision: 1,
      updatedAt: new Date().toISOString(),
      payload: { name: 'Home' },
    };
    const deps = { env, repository };
    const first = await writeDocument(deps, alice, 'prj_data', document, null);
    expect(first.conflict).toBe(false);
    expect(first.document.revision).toBe(1);

    const stale = await writeDocument(deps, alice, 'prj_data', document, 9);
    expect(stale.conflict).toBe(true);

    const documents = await readDocuments(deps, alice, 'prj_data', 'site');
    expect(documents).toHaveLength(1);
    expect(documents[0].payload).toEqual({ name: 'Home' });
  });
});

describe('HTTPS connector adapter', () => {
  it('sends the gateway token and optimistic revision header, and maps conflicts', async () => {
    const repository = createMemoryDataConnectionRepository();
    const mock = createInMemoryMockD1();
    seedProject(mock);
    const env = createTestEnv(mock.db);
    const connection: DataConnectionRecord = {
      connectionId: 'conn_1',
      organizationId: 'org_data',
      projectId: 'prj_data',
      provider: 'byo_connector',
      status: 'active',
      endpointUrl: 'https://connector.example.com',
      publishableKey: null,
      connectorDatabase: 'sqlite',
      label: 'NAS',
      lastCheckedAt: null,
      lastErrorCode: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const adapter = getAdapter('byo_connector', repository);
    const document: ProjectDocument = {
      projectId: 'prj_data',
      collection: 'cms',
      resourceId: 'posts',
      revision: 1,
      updatedAt: new Date().toISOString(),
      payload: { rows: [] },
    };

    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock: FetchLike = async (url, init) => {
      calls.push({ url, init });
      if (String(url).endsWith('/health')) {
        return jsonResponse({ ok: true, provider: 'connector', database: 'sqlite' });
      }
      if (init?.method === 'PUT') return jsonResponse({ document }, 409);
      return jsonResponse({ documents: [document] });
    };

    expect((await adapter.test(connection, 'connector-secret', fetchMock)).ok).toBe(true);
    expect(await adapter.read(connection, 'connector-secret', fetchMock, { collection: 'cms' })).toHaveLength(1);
    const result = await adapter.write(connection, 'connector-secret', fetchMock, document, 4);
    expect(result.conflict).toBe(true);
    expect(calls.find((call) => call.init?.method === 'PUT')?.init?.headers).toMatchObject({ 'If-Match': '4' });
    expect(calls.find((call) => call.url.includes('/health'))?.init?.headers).toMatchObject({
      Authorization: 'Bearer connector-secret',
    });
    expect(env.TOKEN_ENCRYPTION_KEY).toBeTruthy();
  });

  it('rejects a connector that reports a different provider', async () => {
    const adapter = getAdapter('byo_connector', createMemoryDataConnectionRepository());
    const connection: DataConnectionRecord = {
      connectionId: 'conn_2',
      organizationId: 'org_data',
      projectId: 'prj_data',
      provider: 'byo_connector',
      status: 'pending',
      endpointUrl: 'https://connector.example.com',
      publishableKey: null,
      connectorDatabase: 'postgres',
      label: 'PG',
      lastCheckedAt: null,
      lastErrorCode: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const fetchMock: FetchLike = async () => jsonResponse({ ok: true, provider: 'cloudflare', database: 'd1' });
    await expect(adapter.test(connection, 'secret-token', fetchMock)).rejects.toMatchObject({
      code: 'PROVIDER_MISMATCH',
    });
  });
});

describe('Supabase-owned provider repository', () => {
  function supabaseEnv() {
    const mock = createInMemoryMockD1();
    return createTestEnv(mock.db, {
      SUPABASE_URL: 'https://demo.supabase.co',
      SUPABASE_SECRET_KEY: 'sb_secret_admin_key',
    });
  }

  function fakeSupabaseFetch() {
    const store: Record<string, Row[]> = {
      data_connections: [],
      data_connection_credentials: [],
      cloud_data_documents: [],
    };
    const authHeaders: Array<Record<string, string>> = [];

    const matches = (row: Row, params: URLSearchParams) =>
      Array.from(params.entries()).every(([key, value]) => {
        if (['select', 'order', 'limit'].includes(key) || !value.startsWith('eq.')) return true;
        return String(row[key]) === value.slice(3);
      });

    const fetchImpl: FetchLike = async (input, init) => {
      const url = new URL(input);
      const table = url.pathname.split('/').pop() || '';
      const params = url.searchParams;
      const method = init?.method || 'GET';
      const rows = store[table] || [];
      authHeaders.push(Object.fromEntries(new Headers(init?.headers).entries()));

      if (method === 'GET') {
        const limit = Number(params.get('limit') || rows.length);
        return jsonResponse(rows.filter((row) => matches(row, params)).slice(0, limit));
      }
      if (method === 'POST') {
        const body = JSON.parse(String(init?.body || '{}')) as Row;
        const prefer = String(new Headers(init?.headers).get('Prefer') || '');
        const key = table === 'data_connections'
          ? String(body.connection_id)
          : table === 'data_connection_credentials'
          ? String(body.connection_id)
          : `${body.project_id}:${body.collection}:${body.resource_id}`;
        const rowKey = (row: Row) => table === 'cloud_data_documents'
          ? `${row.project_id}:${row.collection}:${row.resource_id}`
          : String(row.connection_id);
        const index = rows.findIndex((row) => rowKey(row) === key);
        if (index >= 0) rows[index] = { ...rows[index], ...body };
        else rows.push({ ...body });
        return jsonResponse(prefer.includes('return=representation') ? [rows.find((row) => rowKey(row) === key)] : [], 201);
      }
      if (method === 'PATCH') {
        const body = JSON.parse(String(init?.body || '{}')) as Row;
        const updated = rows.filter((row) => matches(row, params));
        updated.forEach((row) => Object.assign(row, body));
        return jsonResponse(updated);
      }
      if (method === 'DELETE') {
        const toDelete = new Set(rows.filter((row) => matches(row, params)));
        store[table] = rows.filter((row) => !toDelete.has(row));
        return new Response('', { status: 200 });
      }
      return jsonResponse([], 405);
    };
    return { fetchImpl, store, authHeaders };
  }

  type Row = Record<string, unknown>;

  it('fails closed when Supabase admin configuration is missing', async () => {
    const mock = createInMemoryMockD1();
    const env = createTestEnv(mock.db, { SUPABASE_URL: 'https://demo.supabase.co' });
    await expect(createSupabaseDataConnectionRepository(env).getActive('prj_data')).rejects.toMatchObject({
      code: 'SUPABASE_ADMIN_NOT_CONFIGURED',
    });
  });

  it('stores connections, encrypted credentials and managed documents in Supabase', async () => {
    const env = supabaseEnv();
    const { fetchImpl, store, authHeaders } = fakeSupabaseFetch();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchImpl as unknown as typeof fetch;
    try {
      const repository = createSupabaseDataConnectionRepository(env);
      const now = new Date().toISOString();
      const record: DataConnectionRecord = {
        connectionId: 'conn_supabase_1',
        organizationId: 'org_data',
        projectId: 'prj_data',
        provider: 'byo_supabase',
        status: 'active',
        endpointUrl: 'https://studio.supabase.co',
        publishableKey: null,
        connectorDatabase: null,
        label: 'Studio',
        lastCheckedAt: now,
        lastErrorCode: null,
        createdAt: now,
        updatedAt: now,
      };
      await repository.insert(record);
      expect((await repository.getActive('prj_data'))?.connectionId).toBe(record.connectionId);
      expect((await repository.list('prj_data'))).toHaveLength(1);

      const ciphertext = btoa('encrypted-ciphertext');
      const iv = btoa('iv-12-bytes!!');
      await repository.putCredential({
        connectionId: record.connectionId,
        encryptedSecret: ciphertext,
        encryptionIv: iv,
        keyVersion: 'v1',
        createdAt: now,
        updatedAt: now,
      });
      expect(String(store.data_connection_credentials[0].encrypted_secret)).toMatch(/^\\x/);
      const restored = await repository.getCredential(record.connectionId);
      expect(restored?.encryptedSecret).toBe(ciphertext);
      expect(restored?.encryptionIv).toBe(iv);

      const first = await repository.putDocument({
        projectId: 'prj_data',
        collection: 'site',
        resourceId: 'home',
        revision: 1,
        updatedAt: now,
        payload: { title: 'First' },
      }, null);
      expect(first.conflict).toBe(false);
      expect(first.document.revision).toBe(1);
      const stale = await repository.putDocument({
        projectId: 'prj_data',
        collection: 'site',
        resourceId: 'home',
        revision: 1,
        updatedAt: now,
        payload: { title: 'Stale' },
      }, 9);
      expect(stale.conflict).toBe(true);
      expect((await repository.getDocument('prj_data', 'site', 'home'))?.payload).toEqual({ title: 'First' });

      expect(authHeaders.every((headers) => headers.apikey === 'sb_secret_admin_key')).toBe(true);
      expect(authHeaders.every((headers) => headers.authorization === 'Bearer sb_secret_admin_key')).toBe(true);
      expect(JSON.stringify(store)).not.toContain('encrypted-ciphertext');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('data provider routes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('lists capabilities and marks legacy storage as unavailable', async () => {
    const mock = createInMemoryMockD1();
    const env = createTestEnv(mock.db);
    const response = (await handleDataProviderRequest(
      consoleRequest('/api/console/data-connections/providers'),
      env,
      '/api/console/data-connections/providers'
    ))!;
    expect(response.status).toBe(200);
    const body = (await response.json()) as { providers: Array<{ provider: string; available: boolean }> };
    expect(body.providers.map((p) => p.provider)).toEqual([
      'builly_cloud',
      'byo_supabase',
      'byo_cloudflare',
      'byo_connector',
      'legacy_drive_sheets',
    ]);
    expect(body.providers.find((p) => p.provider === 'legacy_drive_sheets')?.available).toBe(false);
  });

  it('creates, reads and writes through the active managed provider', async () => {
    const mock = createInMemoryMockD1();
    seedProject(mock);
    const env = createTestEnv(mock.db, {
      DATA_PROVIDER_REPO: createMemoryDataConnectionRepository(),
    });

    const created = (await handleDataProviderRequest(
      consoleRequest('/api/console/data-connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: 'prj_data', provider: 'builly_cloud', label: 'Managed DB' }),
      }),
      env,
      '/api/console/data-connections'
    ))!;
    expect(created.status).toBe(201);
    const { connection } = (await created.json()) as { connection: DataConnectionRecord };
    expect(connection.status).toBe('active');

    const write = (await handleDataProviderRequest(
      consoleRequest('/api/data/prj_data/documents/site/home', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'If-Match': '*' },
        body: JSON.stringify({ collection: 'site', resourceId: 'home', payload: { title: 'Hello' } }),
      }),
      env,
      '/api/data/prj_data/documents/site/home'
    ))!;
    expect(write.status).toBe(200);

    const read = (await handleDataProviderRequest(
      consoleRequest('/api/data/prj_data/documents/site/home'),
      env,
      '/api/data/prj_data/documents/site/home'
    ))!;
    expect(read.status).toBe(200);
    const body = (await read.json()) as { document: ProjectDocument };
    expect(body.document.payload).toEqual({ title: 'Hello' });
  });

  it('requires a session and rejects unsupported providers', async () => {
    const mock = createInMemoryMockD1();
    seedProject(mock);
    const env = createTestEnv(mock.db, {
      DATA_PROVIDER_REPO: createMemoryDataConnectionRepository(),
    });

    const unauth = (await handleDataProviderRequest(
      new Request('https://worker.example/api/console/data-connections?project_id=prj_data'),
      env,
      '/api/console/data-connections'
    ))!;
    expect(unauth.status).toBe(401);

    const invalid = (await handleDataProviderRequest(
      consoleRequest('/api/console/data-connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: 'prj_data', provider: 'mysql', label: 'MySQL', secret: 'secret-value' }),
      }),
      env,
      '/api/console/data-connections'
    ))!;
    expect(invalid.status).toBe(400);
    expect((await invalid.json())).toMatchObject({ code: 'PROVIDER_UNSUPPORTED' });

    await expect(
      requireProjectAccess(mock.db, 'missing_project', alice.ownerId, ['owner'])
    ).rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN' });
  });
});
