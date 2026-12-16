import { database } from '../supabaseDb';
import { requireProjectAccess } from '../workspaceHierarchyService';
import { decryptSecret, encryptSecret } from '../../security/encryption';
import { VerifiedSession, WorkerEnv } from '../../types';
import { getAdapter } from './adapters';
import { createSupabaseDataConnectionRepository } from './repositorySupabase';
import {
  DataCollection,
  DataConnectionRecord,
  DataProviderError,
  FetchLike,
  ProjectDocument,
  ProviderConfig,
  ProviderTestResult,
  ProviderWriteResult,
} from './types';
import { assertReplacementProvider, validateProviderConfig } from './validation';

export interface GatewayDeps {
  env: WorkerEnv;
  repository?: ReturnType<typeof createSupabaseDataConnectionRepository>;
  fetchImpl?: FetchLike;
}

function repository(deps: GatewayDeps) {
  return deps.repository ?? createSupabaseDataConnectionRepository(deps.env);
}

function fetchImpl(deps: GatewayDeps): FetchLike {
  return deps.fetchImpl ?? ((input, init) => fetch(input, init));
}

function makeId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `conn_${hex}`;
}

async function encryptForStorage(deps: GatewayDeps, secret: string) {
  const key = deps.env.TOKEN_ENCRYPTION_KEY;
  if (!key) {
    throw new DataProviderError('Credential encryption is not configured.', 503, 'ENCRYPTION_NOT_CONFIGURED', false);
  }
  return encryptSecret(secret, key);
}

async function resolveSecret(deps: GatewayDeps, connection: DataConnectionRecord): Promise<string> {
  if (connection.provider === 'builly_cloud') return '';
  const stored = await repository(deps).getCredential(connection.connectionId);
  if (!stored || !deps.env.TOKEN_ENCRYPTION_KEY) {
    throw new DataProviderError(
      'The connection secret is missing or unavailable. Reconnect this provider.',
      409,
      'CONNECTION_SECRET_MISSING',
      false
    );
  }
  return decryptSecret(stored.encryptedSecret, stored.encryptionIv, deps.env.TOKEN_ENCRYPTION_KEY);
}

async function authorize(
  deps: GatewayDeps,
  session: VerifiedSession,
  projectId: string,
  roles: readonly ('owner' | 'admin' | 'editor' | 'viewer')[]
) {
  return requireProjectAccess(database(deps.env), projectId, session.ownerId, roles);
}

/**
 * Browser responses never contain credentials. Publishable keys are intentional
 * public identifiers; endpoints and status are safe operational metadata.
 */
export function redactConnection(connection: DataConnectionRecord): DataConnectionRecord {
  const { ...safe } = connection;
  return safe;
}

export async function listConnections(
  deps: GatewayDeps,
  session: VerifiedSession,
  projectId: string
): Promise<DataConnectionRecord[]> {
  await authorize(deps, session, projectId, ['owner', 'admin', 'editor', 'viewer']);
  const records = await repository(deps).list(projectId);
  return records.map(redactConnection);
}

export async function createConnection(
  deps: GatewayDeps,
  session: VerifiedSession,
  projectId: string,
  input: Partial<ProviderConfig>
): Promise<DataConnectionRecord> {
  const { project } = await authorize(deps, session, projectId, ['owner', 'admin']);
  const config = validateProviderConfig(input);
  const now = new Date().toISOString();

  const probe: DataConnectionRecord = {
    connectionId: makeId(),
    organizationId: project.org_id,
    projectId,
    provider: config.provider,
    status: 'pending',
    endpointUrl: config.endpointUrl,
    publishableKey: config.publishableKey,
    connectorDatabase: config.connectorDatabase,
    label: config.label,
    lastCheckedAt: null,
    lastErrorCode: null,
    createdAt: now,
    updatedAt: now,
  };

  const adapter = getAdapter(config.provider, repository(deps));
  let test: ProviderTestResult;
  try {
    test = await adapter.test(probe, config.secret ?? '', fetchImpl(deps));
  } catch (err) {
    throw err instanceof DataProviderError
      ? err
      : new DataProviderError('The provider connection test failed.', 502, 'CONNECTION_TEST_FAILED');
  }
  if (!test.ok) {
    throw new DataProviderError('The provider connection test did not succeed.', 502, 'CONNECTION_TEST_FAILED', false);
  }

  // Activate exactly one provider per project. Existing provider state stays in
  // the table as disconnected history; no customer data is deleted here.
  for (const existing of await repository(deps).list(projectId)) {
    if (existing.status === 'active') {
      await repository(deps).updateStatus(existing.connectionId, 'disconnected', {});
    }
  }

  const record: DataConnectionRecord = {
    ...probe,
    status: 'active',
    lastCheckedAt: test.checkedAt,
    lastErrorCode: null,
    updatedAt: new Date().toISOString(),
  };
  await repository(deps).insert(record);
  if (config.secret) {
    const encrypted = await encryptForStorage(deps, config.secret);
    await repository(deps).putCredential({
      connectionId: record.connectionId,
      encryptedSecret: encrypted.ciphertext,
      encryptionIv: encrypted.iv,
      keyVersion: 'v1',
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
  }
  return redactConnection(record);
}

export async function testConnection(
  deps: GatewayDeps,
  session: VerifiedSession,
  connectionId: string
): Promise<ProviderTestResult> {
  const store = repository(deps);
  const connection = await store.getById(connectionId);
  if (!connection) {
    throw new DataProviderError('Connection not found.', 404, 'CONNECTION_NOT_FOUND', false);
  }
  await authorize(deps, session, connection.projectId, ['owner', 'admin']);
  const adapter = getAdapter(connection.provider, store);
  try {
    const result = await adapter.test(connection, await resolveSecret(deps, connection), fetchImpl(deps));
    await store.updateStatus(connectionId, connection.status === 'active' ? 'active' : 'error', {
      lastCheckedAt: result.checkedAt,
      lastErrorCode: null,
    });
    return result;
  } catch (err) {
    const failure = err instanceof DataProviderError ? err : new DataProviderError('Connection test failed.', 502, 'CONNECTION_TEST_FAILED');
    await store.updateStatus(connectionId, 'error', {
      lastCheckedAt: new Date().toISOString(),
      lastErrorCode: failure.code,
    });
    throw failure;
  }
}

export async function deleteConnection(
  deps: GatewayDeps,
  session: VerifiedSession,
  connectionId: string
): Promise<{ deleted: boolean; connectionId: string }> {
  const store = repository(deps);
  const connection = await store.getById(connectionId);
  if (!connection) {
    throw new DataProviderError('Connection not found.', 404, 'CONNECTION_NOT_FOUND', false);
  }
  await authorize(deps, session, connection.projectId, ['owner', 'admin']);
  await store.remove(connectionId);
  return { deleted: true, connectionId };
}

async function activeConnection(deps: GatewayDeps, projectId: string): Promise<DataConnectionRecord> {
  const connection = await repository(deps).getActive(projectId);
  if (!connection) {
    throw new DataProviderError(
      'No active database provider is configured for this project. Existing legacy data is left untouched.',
      409,
      'NO_ACTIVE_CONNECTION',
      false
    );
  }
  assertReplacementProvider(connection.provider);
  return connection;
}

export async function readDocuments(
  deps: GatewayDeps,
  session: VerifiedSession,
  projectId: string,
  collection: DataCollection,
  resourceId?: string
): Promise<ProjectDocument[]> {
  await authorize(deps, session, projectId, ['owner', 'admin', 'editor', 'viewer']);
  const connection = await activeConnection(deps, projectId);
  const store = repository(deps);
  return getAdapter(connection.provider, store).read(connection, await resolveSecret(deps, connection), fetchImpl(deps), {
    collection,
    resourceId,
  });
}

export async function writeDocument(
  deps: GatewayDeps,
  session: VerifiedSession,
  projectId: string,
  document: ProjectDocument,
  expectedRevision: number | null
): Promise<ProviderWriteResult> {
  await authorize(deps, session, projectId, ['owner', 'admin', 'editor']);
  const connection = await activeConnection(deps, projectId);
  const store = repository(deps);
  return getAdapter(connection.provider, store).write(
    connection,
    await resolveSecret(deps, connection),
    fetchImpl(deps),
    document,
    expectedRevision
  );
}

export async function deleteDocument(
  deps: GatewayDeps,
  session: VerifiedSession,
  projectId: string,
  collection: DataCollection,
  resourceId: string
): Promise<void> {
  await authorize(deps, session, projectId, ['owner', 'admin', 'editor']);
  const connection = await activeConnection(deps, projectId);
  const store = repository(deps);
  await getAdapter(connection.provider, store).remove(connection, await resolveSecret(deps, connection), fetchImpl(deps), {
    collection,
    resourceId,
  });
}

export async function getActiveConnection(
  deps: GatewayDeps,
  session: VerifiedSession,
  projectId: string
): Promise<DataConnectionRecord | null> {
  await authorize(deps, session, projectId, ['owner', 'admin', 'editor', 'viewer']);
  const connection = await repository(deps).getActive(projectId);
  return connection ? redactConnection(connection) : null;
}
