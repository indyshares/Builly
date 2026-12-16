import {
  CONNECTOR_DATABASES,
  ConnectorDatabase,
  DataProviderError,
  DATA_COLLECTIONS,
  DataCollection,
  DataProviderKind,
  ProjectDocument,
  ProviderConfig,
  REPLACEMENT_DATA_PROVIDERS,
} from './types';

const SUPABASE_ORIGIN = /^https:\/\/[a-z0-9-]{1,63}\.supabase\.co\/?$/i;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  '127.0.0.1',
  '::1',
  '[::1]',
  '0.0.0.0',
]);

function isPrivateIPv4(hostname: string): boolean {
  const parts = hostname.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return false;
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

/**
 * Only public HTTPS endpoints are accepted. The Worker never opens a raw socket
 * to a customer database and never follows a URL that points back at its own
 * network, which keeps BYO configuration from becoming an SSRF primitive.
 */
export function validateEndpoint(rawUrl: string, provider: DataProviderKind): string {
  const value = rawUrl.trim();
  if (!value) {
    throw new DataProviderError('An HTTPS endpoint URL is required.', 400, 'ENDPOINT_REQUIRED');
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new DataProviderError('The endpoint URL is not a valid URL.', 400, 'ENDPOINT_INVALID');
  }

  if (url.protocol !== 'https:') {
    throw new DataProviderError('The endpoint must use HTTPS.', 400, 'ENDPOINT_NOT_HTTPS');
  }
  if (url.username || url.password) {
    throw new DataProviderError('Credentials must not be embedded in the endpoint URL.', 400, 'ENDPOINT_HAS_CREDENTIALS');
  }
  if (url.search || url.hash) {
    throw new DataProviderError('The endpoint URL must not contain a query string or fragment.', 400, 'ENDPOINT_HAS_QUERY');
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new DataProviderError('Private or local hostnames cannot be used as an endpoint.', 400, 'ENDPOINT_PRIVATE');
  }
  if (isPrivateIPv4(hostname) || hostname.startsWith('fc') || hostname.startsWith('fd') || hostname.startsWith('fe80')) {
    throw new DataProviderError('Private IP addresses cannot be used as an endpoint.', 400, 'ENDPOINT_PRIVATE');
  }
  if (url.port && url.port !== '443') {
    throw new DataProviderError('The endpoint must use the standard HTTPS port.', 400, 'ENDPOINT_PORT_INVALID');
  }

  if (provider === 'byo_supabase' && !SUPABASE_ORIGIN.test(`${url.origin}/`)) {
    throw new DataProviderError(
      'A Supabase connection requires a canonical https://<project-ref>.supabase.co URL.',
      400,
      'ENDPOINT_NOT_SUPABASE'
    );
  }

  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export function validateProviderConfig(input: Partial<ProviderConfig>): ProviderConfig {
  const provider = input.provider as DataProviderKind;
  if (!provider || !REPLACEMENT_DATA_PROVIDERS.includes(provider)) {
    throw new DataProviderError(
      'Unsupported data provider. Supported providers use Supabase, Cloudflare, or an HTTPS SQLite/PostgreSQL connector.',
      400,
      'PROVIDER_UNSUPPORTED'
    );
  }

  const label = (input.label || '').trim().slice(0, 80);
  if (!label) {
    throw new DataProviderError('A connection label is required.', 400, 'LABEL_REQUIRED');
  }

  let endpointUrl: string | null = null;
  if (provider !== 'builly_cloud') {
    endpointUrl = validateEndpoint(input.endpointUrl || '', provider);
  }

  let connectorDatabase: ConnectorDatabase | null = null;
  if (provider === 'byo_connector' || provider === 'byo_cloudflare') {
    const requested = input.connectorDatabase;
    if (!requested || !CONNECTOR_DATABASES.includes(requested)) {
      throw new DataProviderError(
        'Choose the connector database: sqlite or postgres.',
        400,
        'CONNECTOR_DATABASE_REQUIRED'
      );
    }
    connectorDatabase = requested;
  }

  let secret: string | null = null;
  if (provider !== 'builly_cloud') {
    const rawSecret = (input.secret || '').trim();
    if (rawSecret.length < 8 || rawSecret.length > 512) {
      throw new DataProviderError(
        'A gateway token or secret key of at least 8 characters is required. It is encrypted before storage and never returned.',
        400,
        'SECRET_REQUIRED'
      );
    }
    secret = rawSecret;
  }

  let publishableKey: string | null = null;
  if (input.publishableKey) {
    const key = input.publishableKey.trim();
    if (key.length < 8 || key.length > 512 || /\s/.test(key)) {
      throw new DataProviderError('The publishable key is not valid.', 400, 'PUBLISHABLE_KEY_INVALID');
    }
    publishableKey = key;
  }

  return { provider, label, endpointUrl, secret, publishableKey, connectorDatabase };
}

export function validateCollection(value: string): DataCollection {
  if (!DATA_COLLECTIONS.includes(value as DataCollection)) {
    throw new DataProviderError('Unknown document collection.', 400, 'COLLECTION_INVALID');
  }
  return value as DataCollection;
}

export function validateResourceId(value: string): string {
  const id = (value || '').trim();
  if (!id || id.length > 160 || /[\r\n\0]/.test(id)) {
    throw new DataProviderError('A valid resource id is required.', 400, 'RESOURCE_ID_INVALID');
  }
  return id;
}

export function validateDocument(input: unknown, projectId: string): ProjectDocument {
  if (!input || typeof input !== 'object') {
    throw new DataProviderError('A document payload is required.', 400, 'DOCUMENT_INVALID');
  }
  const candidate = input as Partial<ProjectDocument> & { payload?: unknown };
  const collection = validateCollection(candidate.collection || '');
  const resourceId = validateResourceId(candidate.resourceId || '');
  if (candidate.projectId && candidate.projectId !== projectId) {
    throw new DataProviderError('Document project does not match the active project.', 403, 'DOCUMENT_PROJECT_MISMATCH');
  }
  if (candidate.payload === undefined || candidate.payload === null) {
    throw new DataProviderError('Document payload cannot be empty.', 400, 'DOCUMENT_INVALID');
  }
  return {
    projectId,
    collection,
    resourceId,
    revision: Number.isInteger(candidate.revision) && (candidate.revision ?? 0) >= 0 ? candidate.revision! : 1,
    updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : new Date().toISOString(),
    payload: candidate.payload,
  };
}

export function assertReplacementProvider(provider: DataProviderKind): void {
  if (!REPLACEMENT_DATA_PROVIDERS.includes(provider)) {
    throw new DataProviderError(
      'This provider is read-only and cannot be used for writes or as a fallback.',
      409,
      'PROVIDER_NOT_WRITABLE'
    );
  }
}
