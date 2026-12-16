import { buildConsoleApiUrl } from '../../config/apiConfig';
import { supabase } from '../identity/supabaseClient';

export type DataProviderKind =
  | 'builly_cloud'
  | 'byo_supabase'
  | 'byo_cloudflare'
  | 'byo_connector'
  | 'legacy_drive_sheets';

export type ConnectorDatabase = 'sqlite' | 'postgres';

export type DataCollection =
  | 'site'
  | 'pages'
  | 'cms'
  | 'inbox'
  | 'assets'
  | 'releases'
  | 'runtime';

export interface ProviderCapability {
  provider: DataProviderKind;
  label: string;
  available: boolean;
  requiresSecret: boolean;
  requiresEndpoint: boolean;
  allowedDatabases: readonly ConnectorDatabase[] | null;
  note: string;
}

export interface DataConnectionRecord {
  connectionId: string;
  organizationId: string;
  projectId: string;
  provider: DataProviderKind;
  status: 'pending' | 'active' | 'error' | 'disconnected';
  endpointUrl: string | null;
  publishableKey: string | null;
  connectorDatabase: ConnectorDatabase | null;
  label: string;
  lastCheckedAt: string | null;
  lastErrorCode: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderConfigInput {
  provider: DataProviderKind;
  label: string;
  endpointUrl?: string | null;
  secret?: string | null;
  publishableKey?: string | null;
  connectorDatabase?: ConnectorDatabase | null;
}

export interface ProviderTestResult {
  ok: boolean;
  provider: DataProviderKind;
  detail: string;
  checkedAt: string;
}

export interface ProjectDocument {
  projectId: string;
  collection: DataCollection;
  resourceId: string;
  revision: number;
  updatedAt: string;
  payload: unknown;
}

export class DataProviderApiError extends Error {
  status: number;
  code: string;
  retryable: boolean;

  constructor(message: string, status = 500, code = 'DATA_PROVIDER_ERROR', retryable = true) {
    super(message);
    this.name = 'DataProviderApiError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
  if (data.session?.access_token) {
    headers.set('Authorization', `Bearer ${data.session.access_token}`);
  }
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  const response = await fetch(buildConsoleApiUrl(path), {
    ...init,
    headers,
    credentials: 'include',
  });
  const text = await response.text();
  let body: Record<string, unknown> = {};
  if (text) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>;
    } catch {
      throw new DataProviderApiError('The data provider API returned an invalid response.', response.status);
    }
  }
  if (!response.ok) {
    throw new DataProviderApiError(
      typeof body.error === 'string' ? body.error : 'The data provider request failed.',
      response.status,
      typeof body.code === 'string' ? body.code : 'DATA_PROVIDER_ERROR',
      body.retryable !== false
    );
  }
  return body as T;
}

export const dataProviderApiClient = {
  listProviders(): Promise<{ providers: ProviderCapability[] }> {
    return request('/api/console/data-connections/providers');
  },

  listConnections(projectId: string): Promise<{ connections: DataConnectionRecord[] }> {
    return request(`/api/console/data-connections?project_id=${encodeURIComponent(projectId)}`);
  },

  getActiveConnection(projectId: string): Promise<{ connection: DataConnectionRecord | null }> {
    return request(`/api/console/data-connections/active?project_id=${encodeURIComponent(projectId)}`);
  },

  createConnection(projectId: string, config: ProviderConfigInput): Promise<{ connection: DataConnectionRecord }> {
    return request('/api/console/data-connections', {
      method: 'POST',
      body: JSON.stringify({ projectId, ...config }),
    });
  },

  testConnection(connectionId: string): Promise<{ result: ProviderTestResult }> {
    return request(`/api/console/data-connections/${encodeURIComponent(connectionId)}/test`, {
      method: 'POST',
    });
  },

  deleteConnection(connectionId: string): Promise<{ deleted: boolean }> {
    return request(`/api/console/data-connections/${encodeURIComponent(connectionId)}`, {
      method: 'DELETE',
    });
  },

  readDocuments(projectId: string, collection: DataCollection): Promise<{ documents: ProjectDocument[] }> {
    return request(
      `/api/data/${encodeURIComponent(projectId)}/documents?collection=${encodeURIComponent(collection)}`
    );
  },

  readDocument(
    projectId: string,
    collection: DataCollection,
    resourceId: string
  ): Promise<{ document: ProjectDocument | null }> {
    return request(
      `/api/data/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(
        collection
      )}/${encodeURIComponent(resourceId)}`
    );
  },

  writeDocument(
    projectId: string,
    collection: DataCollection,
    resourceId: string,
    payload: unknown,
    expectedRevision: number | null
  ): Promise<{ document: ProjectDocument; conflict: boolean }> {
    return request(
      `/api/data/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(
        collection
      )}/${encodeURIComponent(resourceId)}`,
      {
        method: 'PUT',
        headers: { 'If-Match': expectedRevision === null ? '*' : String(expectedRevision) },
        body: JSON.stringify({ collection, resourceId, payload, expectedRevision }),
      }
    );
  },
};
