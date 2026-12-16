import {
  DataCollection,
  DataConnectionRecord,
  DataProviderError,
  DataProviderKind,
  FetchLike,
  ProjectDocument,
  ProviderAdapter,
  ProviderTestResult,
  ProviderWriteResult,
} from './types';
import { DataConnectionRepository } from './types';
import { assertReplacementProvider } from './validation';

type JsonObject = Record<string, unknown>;

async function readJson(response: Response): Promise<JsonObject> {
  const text = await response.text();
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as JsonObject) : {};
  } catch {
    return {};
  }
}

function errorMessage(body: JsonObject, fallback: string): string {
  const message = body.message ?? body.error ?? body.error_description;
  return typeof message === 'string' && message ? message : fallback;
}

function ensureOk(response: Response, body: JsonObject, fallback: string): void {
  if (!response.ok) {
    throw new DataProviderError(
      errorMessage(body, fallback),
      response.status === 401 || response.status === 403
        ? 502
        : response.status >= 500
        ? 502
        : 400,
      response.status === 409 ? 'DOCUMENT_CONFLICT' : 'PROVIDER_REQUEST_FAILED',
      response.status < 500
    );
  }
}

function normalizeDocument(input: unknown, projectId: string): ProjectDocument {
  if (!input || typeof input !== 'object') {
    throw new DataProviderError('Provider returned an invalid document.', 502, 'PROVIDER_BAD_RESPONSE');
  }
  const value = input as Partial<ProjectDocument>;
  if (!value.collection || !value.resourceId) {
    throw new DataProviderError('Provider returned an incomplete document.', 502, 'PROVIDER_BAD_RESPONSE');
  }
  return {
    projectId: value.projectId || projectId,
    collection: value.collection,
    resourceId: value.resourceId,
    revision: Number.isInteger(value.revision) ? value.revision! : 1,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : new Date().toISOString(),
    payload: value.payload ?? {},
  };
}

function normalizeDocuments(input: unknown, projectId: string): ProjectDocument[] {
  if (Array.isArray(input)) return input.map((item) => normalizeDocument(item, projectId));
  if (input && typeof input === 'object') {
    const body = input as JsonObject;
    if (Array.isArray(body.documents)) {
      return body.documents.map((item) => normalizeDocument(item, projectId));
    }
    if (body.document) return [normalizeDocument(body.document, projectId)];
  }
  return [];
}

function endpoint(connection: DataConnectionRecord): string {
  if (!connection.endpointUrl) {
    throw new DataProviderError('The connection has no endpoint.', 409, 'ENDPOINT_MISSING', false);
  }
  return connection.endpointUrl;
}

/** Shared HTTPS connector contract for customer-hosted SQLite/PostgreSQL gateways. */
class HttpsConnectorAdapter implements ProviderAdapter {
  constructor(
    readonly provider: DataProviderKind,
    private readonly tokenHeader: string,
    private readonly healthProvider: string
  ) {}

  private headers(secret: string, extra: Record<string, string> = {}): Record<string, string> {
    return {
      [this.tokenHeader]: `Bearer ${secret}`,
      Accept: 'application/json',
      ...extra,
    };
  }

  async test(
    connection: DataConnectionRecord,
    secret: string,
    fetchImpl: FetchLike
  ): Promise<ProviderTestResult> {
    const checkedAt = new Date().toISOString();
    try {
      const response = await fetchImpl(`${endpoint(connection)}/health`, {
        method: 'GET',
        headers: this.headers(secret),
      });
      const body = await readJson(response);
      ensureOk(response, body, 'The connector did not accept the gateway token.');
      if (body.provider !== this.healthProvider) {
        throw new DataProviderError(
          `Connector reported provider "${String(body.provider ?? 'unknown')}"; expected "${this.healthProvider}".`,
          502,
          'PROVIDER_MISMATCH',
          false
        );
      }
      const database = typeof body.database === 'string' ? body.database : 'unknown';
      return {
        ok: true,
        provider: this.provider,
        detail: `Connector is reachable (${database}).`,
        checkedAt,
      };
    } catch (err) {
      if (err instanceof DataProviderError) throw err;
      throw new DataProviderError(
        err instanceof Error ? err.message : 'Connector health check failed.',
        502,
        'CONNECTOR_UNREACHABLE'
      );
    }
  }

  async read(
    connection: DataConnectionRecord,
    secret: string,
    fetchImpl: FetchLike,
    query: { collection: DataCollection; resourceId?: string }
  ): Promise<ProjectDocument[]> {
    const params = new URLSearchParams({
      project_id: connection.projectId,
      collection: query.collection,
    });
    if (query.resourceId) params.set('resource_id', query.resourceId);
    const response = await fetchImpl(`${endpoint(connection)}/v1/documents?${params.toString()}`, {
      method: 'GET',
      headers: this.headers(secret),
    });
    const body = await readJson(response);
    ensureOk(response, body, 'Could not read documents from the connector.');
    return normalizeDocuments(body, connection.projectId);
  }

  async write(
    connection: DataConnectionRecord,
    secret: string,
    fetchImpl: FetchLike,
    document: ProjectDocument,
    expectedRevision: number | null
  ): Promise<ProviderWriteResult> {
    const response = await fetchImpl(`${endpoint(connection)}/v1/documents`, {
      method: 'PUT',
      headers: this.headers(secret, {
        'Content-Type': 'application/json',
        'If-Match': expectedRevision === null ? '*' : String(expectedRevision),
      }),
      body: JSON.stringify(document),
    });
    const body = await readJson(response);
    if (response.status === 409) {
      return { document: normalizeDocument(body.document ?? document, connection.projectId), conflict: true };
    }
    ensureOk(response, body, 'Could not write the document to the connector.');
    return {
      document: normalizeDocument(body.document ?? document, connection.projectId),
      conflict: false,
    };
  }

  async remove(
    connection: DataConnectionRecord,
    secret: string,
    fetchImpl: FetchLike,
    query: { collection: DataCollection; resourceId: string }
  ): Promise<void> {
    const params = new URLSearchParams({
      project_id: connection.projectId,
      collection: query.collection,
      resource_id: query.resourceId,
    });
    const response = await fetchImpl(`${endpoint(connection)}/v1/documents?${params.toString()}`, {
      method: 'DELETE',
      headers: this.headers(secret),
    });
    const body = await readJson(response);
    ensureOk(response, body, 'Could not delete the document from the connector.');
  }
}

const SUPABASE_SELECT = 'project_id,collection,resource_id,revision,updated_at,payload';

class SupabaseAdapter implements ProviderAdapter {
  readonly provider = 'byo_supabase' as const;

  private base(connection: DataConnectionRecord): string {
    return `${endpoint(connection)}/rest/v1/builly_project_documents`;
  }

  private headers(secret: string, extra: Record<string, string> = {}): Record<string, string> {
    return {
      apikey: secret,
      Authorization: `Bearer ${secret}`,
      Accept: 'application/json',
      ...extra,
    };
  }

  async test(
    connection: DataConnectionRecord,
    secret: string,
    fetchImpl: FetchLike
  ): Promise<ProviderTestResult> {
    const checkedAt = new Date().toISOString();
    try {
      const response = await fetchImpl(`${this.base(connection)}?select=project_id&limit=1`, {
        method: 'GET',
        headers: this.headers(secret),
      });
      const body = await readJson(response);
      if (response.status === 404) {
        throw new DataProviderError(
          'The Builly document schema is not installed in this Supabase project.',
          502,
          'SCHEMA_MISSING',
          false
        );
      }
      ensureOk(response, body, 'Supabase rejected the gateway credentials.');
      return {
        ok: true,
        provider: this.provider,
        detail: 'Supabase project is reachable and the Builly schema is installed.',
        checkedAt,
      };
    } catch (err) {
      if (err instanceof DataProviderError) throw err;
      throw new DataProviderError('Could not reach the Supabase project.', 502, 'SUPABASE_UNREACHABLE');
    }
  }

  async read(
    connection: DataConnectionRecord,
    secret: string,
    fetchImpl: FetchLike,
    query: { collection: DataCollection; resourceId?: string }
  ): Promise<ProjectDocument[]> {
    const params = new URLSearchParams({
      select: SUPABASE_SELECT,
      project_id: `eq.${connection.projectId}`,
      collection: `eq.${query.collection}`,
    });
    if (query.resourceId) params.set('resource_id', `eq.${query.resourceId}`);
    const response = await fetchImpl(`${this.base(connection)}?${params.toString()}`, {
      method: 'GET',
      headers: this.headers(secret),
    });
    const body = await readJson(response);
    ensureOk(response, body, 'Could not read documents from Supabase.');
    return normalizeDocuments(body, connection.projectId);
  }

  async write(
    connection: DataConnectionRecord,
    secret: string,
    fetchImpl: FetchLike,
    document: ProjectDocument,
    expectedRevision: number | null
  ): Promise<ProviderWriteResult> {
    if (expectedRevision !== null) {
      const existing = await this.read(connection, secret, fetchImpl, {
        collection: document.collection,
        resourceId: document.resourceId,
      });
      if (existing[0] && existing[0].revision !== expectedRevision) {
        return { document: existing[0], conflict: true };
      }
    }
    const response = await fetchImpl(this.base(connection), {
      method: 'POST',
      headers: this.headers(secret, {
        'Content-Type': 'application/json',
        Prefer: 'return=representation,resolution=merge-duplicates',
      }),
      body: JSON.stringify([document]),
    });
    const body = await readJson(response);
    ensureOk(response, body, 'Could not write the document to Supabase.');
    const saved = normalizeDocuments(body, connection.projectId)[0] ?? document;
    return { document: saved, conflict: false };
  }

  async remove(
    connection: DataConnectionRecord,
    secret: string,
    fetchImpl: FetchLike,
    query: { collection: DataCollection; resourceId: string }
  ): Promise<void> {
    const params = new URLSearchParams({
      project_id: `eq.${connection.projectId}`,
      collection: `eq.${query.collection}`,
      resource_id: `eq.${query.resourceId}`,
    });
    const response = await fetchImpl(`${this.base(connection)}?${params.toString()}`, {
      method: 'DELETE',
      headers: this.headers(secret, { Prefer: 'return=minimal' }),
    });
    const body = await readJson(response);
    ensureOk(response, body, 'Could not delete the document from Supabase.');
  }
}

/** Builly-managed storage. No customer endpoint and no customer secret are involved. */
class BuillyCloudAdapter implements ProviderAdapter {
  readonly provider = 'builly_cloud' as const;

  constructor(private readonly repository: DataConnectionRepository) {}

  async test(): Promise<ProviderTestResult> {
    return {
      ok: true,
      provider: this.provider,
      detail: 'Managed Builly Cloud storage is ready.',
      checkedAt: new Date().toISOString(),
    };
  }

  async read(
    connection: DataConnectionRecord
  ): Promise<ProjectDocument[]> {
    return this.repository.listDocuments(connection.projectId);
  }

  async write(
    connection: DataConnectionRecord,
    _secret: string,
    _fetchImpl: FetchLike,
    document: ProjectDocument,
    expectedRevision: number | null
  ): Promise<ProviderWriteResult> {
    return this.repository.putDocument(document, expectedRevision);
  }

  async remove(
    connection: DataConnectionRecord,
    _secret: string,
    _fetchImpl: FetchLike,
    query: { collection: DataCollection; resourceId: string }
  ): Promise<void> {
    await this.repository.deleteDocument(connection.projectId, query.collection, query.resourceId);
  }
}

const legacyAdapter: ProviderAdapter = {
  provider: 'legacy_drive_sheets',
  async test() {
    assertReplacementProvider('legacy_drive_sheets');
    throw new DataProviderError('unreachable', 409, 'PROVIDER_NOT_WRITABLE', false);
  },
  async read() {
    throw new DataProviderError(
      'Legacy Drive & Sheets data is read-only through the compatibility path.',
      409,
      'PROVIDER_NOT_WRITABLE',
      false
    );
  },
  async write() {
    assertReplacementProvider('legacy_drive_sheets');
    throw new DataProviderError('unreachable', 409, 'PROVIDER_NOT_WRITABLE', false);
  },
  async remove() {
    assertReplacementProvider('legacy_drive_sheets');
    throw new DataProviderError('unreachable', 409, 'PROVIDER_NOT_WRITABLE', false);
  },
};

export function getAdapter(
  provider: DataProviderKind,
  repository: DataConnectionRepository
): ProviderAdapter {
  switch (provider) {
    case 'byo_supabase':
      return new SupabaseAdapter();
    case 'byo_cloudflare':
      return new HttpsConnectorAdapter('byo_cloudflare', 'X-Builly-Gateway-Token', 'cloudflare');
    case 'byo_connector':
      return new HttpsConnectorAdapter('byo_connector', 'Authorization', 'connector');
    case 'builly_cloud':
      return new BuillyCloudAdapter(repository);
    case 'legacy_drive_sheets':
      return legacyAdapter;
    default:
      throw new DataProviderError('Unsupported data provider.', 400, 'PROVIDER_UNSUPPORTED', false);
  }
}
