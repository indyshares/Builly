import { WorkerEnv } from '../../types';
import { DataProviderError } from './types';
import {
  ConnectionStatus,
  DataCollection,
  DataConnectionRecord,
  ProjectDocument,
  ProviderWriteResult,
  StoredDataCredential,
} from './types';

/**
 * Owner-scoped provider state and managed documents are stored in Supabase.
 * The Worker uses the service role / secret key server-side; no secret is ever
 * exposed to the browser or returned by an API.
 */

type Row = Record<string, unknown>;

function adminConfig(env: WorkerEnv): { url: string; key: string } {
  const url = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) {
    throw new DataProviderError(
      'Supabase admin URL/key is not configured for the data provider gateway.',
      503,
      'SUPABASE_ADMIN_NOT_CONFIGURED',
      false
    );
  }
  return { url, key };
}

async function rest<T>(
  env: WorkerEnv,
  table: string,
  query: Record<string, string>,
  init: RequestInit = {}
): Promise<T[]> {
  const { url, key } = adminConfig(env);
  const params = new URLSearchParams({ select: '*', ...query });
  const headers = new Headers(init.headers);
  headers.set('apikey', key);
  headers.set('Authorization', `Bearer ${key}`);
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  const response = await fetch(`${url}/rest/v1/${table}?${params.toString()}`, {
    ...init,
    headers,
  });
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!response.ok) {
    const row = Array.isArray(body) ? body[0] : body;
    const message =
      row && typeof row === 'object'
        ? String((row as Row).message || (row as Row).details || (row as Row).hint || 'Supabase request failed.')
        : 'Supabase request failed.';
    throw new DataProviderError(message, response.status >= 500 ? 502 : 400, 'SUPABASE_REQUEST_FAILED');
  }
  if (body == null || body === '') return [];
  return (Array.isArray(body) ? body : [body]) as T[];
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function nullable(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function toConnection(row: Row): DataConnectionRecord {
  return {
    connectionId: str(row.connection_id),
    organizationId: str(row.organization_id),
    projectId: str(row.project_id),
    provider: str(row.provider, 'legacy_drive_sheets') as DataConnectionRecord['provider'],
    status: str(row.status, 'pending') as ConnectionStatus,
    endpointUrl: nullable(row.project_url),
    publishableKey: nullable(row.publishable_key),
    connectorDatabase: nullable(row.connector_database) as DataConnectionRecord['connectorDatabase'],
    label: str(row.label, 'Database connection'),
    lastCheckedAt: nullable(row.last_checked_at),
    lastErrorCode: nullable(row.last_error_code),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

function connectionToRow(record: Partial<DataConnectionRecord>): Row {
  const row: Row = {};
  if (record.connectionId !== undefined) row.connection_id = record.connectionId;
  if (record.organizationId !== undefined) row.organization_id = record.organizationId;
  if (record.projectId !== undefined) row.project_id = record.projectId;
  if (record.provider !== undefined) row.provider = record.provider;
  if (record.status !== undefined) row.status = record.status;
  if (record.endpointUrl !== undefined) row.project_url = record.endpointUrl;
  if (record.publishableKey !== undefined) row.publishable_key = record.publishableKey;
  if (record.connectorDatabase !== undefined) row.connector_database = record.connectorDatabase;
  if (record.label !== undefined) row.label = record.label;
  if (record.lastCheckedAt !== undefined) row.last_checked_at = record.lastCheckedAt;
  if (record.lastErrorCode !== undefined) row.last_error_code = record.lastErrorCode;
  if (record.createdAt !== undefined) row.created_at = record.createdAt;
  if (record.updatedAt !== undefined) row.updated_at = record.updatedAt;
  return row;
}

function base64ToBytea(base64: string): string {
  const binary = atob(base64);
  let hex = '';
  for (let i = 0; i < binary.length; i += 1) {
    hex += binary.charCodeAt(i).toString(16).padStart(2, '0');
  }
  return `\\x${hex}`;
}

function byteaToBase64(value: unknown): string {
  const raw = str(value);
  if (!raw.startsWith('\\x')) return raw;
  const hex = raw.slice(2);
  let binary = '';
  for (let i = 0; i < hex.length; i += 2) {
    binary += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  }
  return btoa(binary);
}

function toCredential(row: Row): StoredDataCredential {
  return {
    connectionId: str(row.connection_id),
    encryptedSecret: byteaToBase64(row.encrypted_secret),
    encryptionIv: byteaToBase64(row.encryption_iv),
    keyVersion: str(row.key_version, 'v1'),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

function toDocument(row: Row): ProjectDocument {
  const payload = row.payload && typeof row.payload === 'object' ? row.payload : {};
  return {
    projectId: str(row.project_id),
    collection: str(row.collection) as DataCollection,
    resourceId: str(row.resource_id),
    revision: Number(row.revision ?? 1),
    updatedAt: str(row.updated_at),
    payload,
  };
}

export function createSupabaseDataConnectionRepository(env: WorkerEnv) {
  const connections = 'data_connections';
  const credentials = 'data_connection_credentials';
  const documents = 'cloud_data_documents';

  const api = {
    async list(projectId?: string): Promise<DataConnectionRecord[]> {
      const query: Record<string, string> = { order: 'created_at.desc' };
      if (projectId) query.project_id = `eq.${projectId}`;
      const rows = await rest<Row>(env, connections, query);
      return rows.map(toConnection);
    },

    async getById(connectionId: string): Promise<DataConnectionRecord | null> {
      const rows = await rest<Row>(env, connections, { connection_id: `eq.${connectionId}`, limit: '1' });
      return rows[0] ? toConnection(rows[0]) : null;
    },

    async getActive(projectId: string): Promise<DataConnectionRecord | null> {
      const rows = await rest<Row>(env, connections, {
        project_id: `eq.${projectId}`,
        status: 'eq.active',
        limit: '1',
      });
      return rows[0] ? toConnection(rows[0]) : null;
    },

    async insert(record: DataConnectionRecord): Promise<DataConnectionRecord> {
      const rows = await rest<Row>(env, connections, {}, {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(connectionToRow(record)),
      });
      const saved = rows[0];
      if (!saved) throw new DataProviderError('Could not create the data connection.', 502, 'CONNECTION_INSERT_FAILED');
      return toConnection(saved);
    },

    async update(connectionId: string, patch: Partial<DataConnectionRecord>): Promise<DataConnectionRecord | null> {
      const body = connectionToRow(patch);
      if (Object.keys(body).length === 0) return api.getById(connectionId);
      body.updated_at = new Date().toISOString();
      const rows = await rest<Row>(env, connections, { connection_id: `eq.${connectionId}` }, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(body),
      });
      return rows[0] ? toConnection(rows[0]) : null;
    },

    async updateStatus(
      connectionId: string,
      status: ConnectionStatus,
      fields: { lastCheckedAt?: string | null; lastErrorCode?: string | null }
    ): Promise<DataConnectionRecord | null> {
      return api.update(connectionId, {
        status,
        lastCheckedAt: fields.lastCheckedAt ?? new Date().toISOString(),
        lastErrorCode: fields.lastErrorCode ?? null,
      });
    },

    async remove(connectionId: string): Promise<boolean> {
      await rest(env, credentials, { connection_id: `eq.${connectionId}` }, {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' },
      });
      await rest(env, connections, { connection_id: `eq.${connectionId}` }, {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' },
      });
      return true;
    },

    async putCredential(credential: StoredDataCredential): Promise<void> {
      const now = new Date().toISOString();
      await rest(env, credentials, {}, {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          connection_id: credential.connectionId,
          encrypted_secret: base64ToBytea(credential.encryptedSecret),
          encryption_iv: base64ToBytea(credential.encryptionIv),
          key_version: credential.keyVersion,
          created_at: credential.createdAt || now,
          updated_at: now,
        }),
      });
    },

    async getCredential(connectionId: string): Promise<StoredDataCredential | null> {
      const rows = await rest<Row>(env, credentials, { connection_id: `eq.${connectionId}`, limit: '1' });
      return rows[0] ? toCredential(rows[0]) : null;
    },

    async getDocument(
      projectId: string,
      collection: DataCollection,
      resourceId: string
    ): Promise<ProjectDocument | null> {
      const rows = await rest<Row>(env, documents, {
        project_id: `eq.${projectId}`,
        collection: `eq.${collection}`,
        resource_id: `eq.${resourceId}`,
        limit: '1',
      });
      return rows[0] ? toDocument(rows[0]) : null;
    },

    async listDocuments(projectId: string, collection?: DataCollection): Promise<ProjectDocument[]> {
      const query: Record<string, string> = { project_id: `eq.${projectId}`, order: 'updated_at.desc' };
      if (collection) query.collection = `eq.${collection}`;
      const rows = await rest<Row>(env, documents, query);
      return rows.map(toDocument);
    },

    async putDocument(document: ProjectDocument, expectedRevision: number | null): Promise<ProviderWriteResult> {
      const current = await api.getDocument(document.projectId, document.collection, document.resourceId);
      if (expectedRevision !== null && (!current || current.revision !== expectedRevision)) {
        return { document: current ?? document, conflict: true };
      }
      const saved: ProjectDocument = {
        ...document,
        revision: (current?.revision ?? 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      const rows = await rest<Row>(env, documents, {}, {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({
          project_id: saved.projectId,
          collection: saved.collection,
          resource_id: saved.resourceId,
          revision: saved.revision,
          updated_at: saved.updatedAt,
          payload: saved.payload,
        }),
      });
      return { document: rows[0] ? toDocument(rows[0]) : saved, conflict: false };
    },

    async deleteDocument(projectId: string, collection: DataCollection, resourceId: string): Promise<void> {
      await rest(env, documents, {
        project_id: `eq.${projectId}`,
        collection: `eq.${collection}`,
        resource_id: `eq.${resourceId}`,
      }, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    },
  };

  return api;
}

/** Type-only guard to keep the repository contract explicit in one place. */
export type SupabaseDataConnectionRepository = ReturnType<typeof createSupabaseDataConnectionRepository>;
