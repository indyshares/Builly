/** Provider-neutral data contract used by every Builly project-data backend. */

export const DATA_PROVIDERS = [
  'builly_cloud',
  'byo_supabase',
  'byo_cloudflare',
  'byo_connector',
  'legacy_drive_sheets',
] as const;

export type DataProviderKind = (typeof DATA_PROVIDERS)[number];

/** Only these backends are accepted for a connection that replaces legacy storage. */
export const REPLACEMENT_DATA_PROVIDERS: readonly DataProviderKind[] = [
  'builly_cloud',
  'byo_supabase',
  'byo_cloudflare',
  'byo_connector',
];

export const DATA_COLLECTIONS = [
  'site',
  'pages',
  'cms',
  'inbox',
  'assets',
  'releases',
  'runtime',
] as const;

export type DataCollection = (typeof DATA_COLLECTIONS)[number];

export const CONNECTOR_DATABASES = ['sqlite', 'postgres'] as const;
export type ConnectorDatabase = (typeof CONNECTOR_DATABASES)[number];

export type ConnectionStatus = 'pending' | 'active' | 'error' | 'disconnected';

export interface ProjectDocument<T = unknown> {
  projectId: string;
  collection: DataCollection;
  resourceId: string;
  revision: number;
  updatedAt: string;
  payload: T;
}

export interface DataConnectionRecord {
  connectionId: string;
  organizationId: string;
  projectId: string;
  provider: DataProviderKind;
  status: ConnectionStatus;
  /** Public endpoint, safe to return to the browser. Never contains credentials. */
  endpointUrl: string | null;
  publishableKey: string | null;
  connectorDatabase: ConnectorDatabase | null;
  label: string;
  lastCheckedAt: string | null;
  lastErrorCode: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredDataCredential {
  connectionId: string;
  encryptedSecret: string;
  encryptionIv: string;
  keyVersion: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderConfig {
  provider: DataProviderKind;
  label: string;
  endpointUrl: string | null;
  /** Secret value. Accepted only by the Worker and encrypted before persistence. */
  secret: string | null;
  publishableKey: string | null;
  connectorDatabase: ConnectorDatabase | null;
}

export interface ProviderTestResult {
  ok: boolean;
  provider: DataProviderKind;
  detail: string;
  checkedAt: string;
}

export interface ProviderWriteResult {
  document: ProjectDocument;
  conflict: boolean;
}

export class DataProviderError extends Error {
  status: number;
  code: string;
  retryable: boolean;

  constructor(message: string, status = 502, code = 'DATA_PROVIDER_ERROR', retryable = true) {
    super(message);
    this.name = 'DataProviderError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }

  toSafeJson(): { error: string; code: string; retryable: boolean } {
    return { error: this.message, code: this.code, retryable: this.retryable };
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ProviderAdapter {
  readonly provider: DataProviderKind;
  test(connection: DataConnectionRecord, secret: string, fetchImpl: FetchLike): Promise<ProviderTestResult>;
  read(
    connection: DataConnectionRecord,
    secret: string,
    fetchImpl: FetchLike,
    query: { collection: DataCollection; resourceId?: string }
  ): Promise<ProjectDocument[]>;
  write(
    connection: DataConnectionRecord,
    secret: string,
    fetchImpl: FetchLike,
    document: ProjectDocument,
    expectedRevision: number | null
  ): Promise<ProviderWriteResult>;
  remove(
    connection: DataConnectionRecord,
    secret: string,
    fetchImpl: FetchLike,
    query: { collection: DataCollection; resourceId: string }
  ): Promise<void>;
}

export interface DataConnectionRepository {
  list(projectId?: string): Promise<DataConnectionRecord[]>;
  getById(connectionId: string): Promise<DataConnectionRecord | null>;
  getActive(projectId: string): Promise<DataConnectionRecord | null>;
  insert(record: DataConnectionRecord): Promise<DataConnectionRecord>;
  update(connectionId: string, patch: Partial<DataConnectionRecord>): Promise<DataConnectionRecord | null>;
  updateStatus(
    connectionId: string,
    status: ConnectionStatus,
    fields: { lastCheckedAt?: string | null; lastErrorCode?: string | null }
  ): Promise<DataConnectionRecord | null>;
  remove(connectionId: string): Promise<boolean>;
  putCredential(credential: StoredDataCredential): Promise<void>;
  getCredential(connectionId: string): Promise<StoredDataCredential | null>;
  getDocument(
    projectId: string,
    collection: DataCollection,
    resourceId: string
  ): Promise<ProjectDocument | null>;
  listDocuments(projectId: string, collection?: DataCollection): Promise<ProjectDocument[]>;
  putDocument(document: ProjectDocument, expectedRevision: number | null): Promise<ProviderWriteResult>;
  deleteDocument(projectId: string, collection: DataCollection, resourceId: string): Promise<void>;
}

export interface ProviderCapability {
  provider: DataProviderKind;
  label: string;
  available: boolean;
  requiresSecret: boolean;
  requiresEndpoint: boolean;
  allowedDatabases: readonly ConnectorDatabase[] | null;
  note: string;
}

export const PROVIDER_CAPABILITIES: readonly ProviderCapability[] = [
  {
    provider: 'builly_cloud',
    label: 'Builly Cloud database',
    available: true,
    requiresSecret: false,
    requiresEndpoint: false,
    allowedDatabases: null,
    note: 'Managed database. Capacity and retention follow your Builly plan.',
  },
  {
    provider: 'byo_supabase',
    label: 'Connect your Supabase',
    available: true,
    requiresSecret: true,
    requiresEndpoint: true,
    allowedDatabases: null,
    note: 'HTTPS Supabase project only. Secret key is encrypted at rest and never returned.',
  },
  {
    provider: 'byo_cloudflare',
    label: 'Connect your Cloudflare Worker',
    available: true,
    requiresSecret: true,
    requiresEndpoint: true,
    allowedDatabases: ['sqlite', 'postgres'],
    note: 'Worker must expose the Builly HTTPS connector contract. D1 or an external database via the connector.',
  },
  {
    provider: 'byo_connector',
    label: 'Connect your own server',
    available: true,
    requiresSecret: true,
    requiresEndpoint: true,
    allowedDatabases: ['sqlite', 'postgres'],
    note: 'Your HTTPS connector backed by SQLite or PostgreSQL. Builly never opens a raw database socket.',
  },
  {
    provider: 'legacy_drive_sheets',
    label: 'Legacy Google Drive & Sheets',
    available: false,
    requiresSecret: false,
    requiresEndpoint: false,
    allowedDatabases: null,
    note: 'Read-only compatibility source. It is not a target for new writes and is never used as a fallback.',
  },
];
