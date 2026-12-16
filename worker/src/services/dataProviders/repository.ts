import {
  ConnectionStatus,
  DataCollection,
  DataConnectionRecord,
  DataProviderError,
  ProjectDocument,
  ProviderWriteResult,
  StoredDataCredential,
} from './types';

/**
 * In-memory repository used only by unit tests. Production owner-scoped data
 * is stored in Supabase via `repositorySupabase.ts`; D1 is never used for
 * provider connections, credentials or managed project documents.
 */
export function createMemoryDataConnectionRepository() {
  const connections = new Map<string, DataConnectionRecord>();
  const credentials = new Map<string, StoredDataCredential>();
  const documents = new Map<string, ProjectDocument>();
  const docKey = (projectId: string, collection: DataCollection, resourceId: string) =>
    `${projectId}::${collection}::${resourceId}`;
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

  const api = {
    async list(projectId?: string): Promise<DataConnectionRecord[]> {
      return Array.from(connections.values())
        .filter((record) => !projectId || record.projectId === projectId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(clone);
    },
    async getById(connectionId: string): Promise<DataConnectionRecord | null> {
      const record = connections.get(connectionId);
      return record ? clone(record) : null;
    },
    async getActive(projectId: string): Promise<DataConnectionRecord | null> {
      const record = Array.from(connections.values()).find(
        (item) => item.projectId === projectId && item.status === 'active'
      );
      return record ? clone(record) : null;
    },
    async insert(record: DataConnectionRecord): Promise<DataConnectionRecord> {
      connections.set(record.connectionId, clone(record));
      return clone(record);
    },
    async update(connectionId: string, patch: Partial<DataConnectionRecord>): Promise<DataConnectionRecord | null> {
      const current = connections.get(connectionId);
      if (!current) return null;
      const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
      connections.set(connectionId, next);
      return clone(next);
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
      credentials.delete(connectionId);
      return connections.delete(connectionId);
    },
    async putCredential(credential: StoredDataCredential): Promise<void> {
      credentials.set(credential.connectionId, clone(credential));
    },
    async getCredential(connectionId: string): Promise<StoredDataCredential | null> {
      const credential = credentials.get(connectionId);
      return credential ? clone(credential) : null;
    },
    async getDocument(projectId: string, collection: DataCollection, resourceId: string): Promise<ProjectDocument | null> {
      const document = documents.get(docKey(projectId, collection, resourceId));
      return document ? clone(document) : null;
    },
    async listDocuments(projectId: string, collection?: DataCollection): Promise<ProjectDocument[]> {
      return Array.from(documents.values())
        .filter((document) => document.projectId === projectId && (!collection || document.collection === collection))
        .map(clone);
    },
    async putDocument(document: ProjectDocument, expectedRevision: number | null): Promise<ProviderWriteResult> {
      const key = docKey(document.projectId, document.collection, document.resourceId);
      const current = documents.get(key);
      if (expectedRevision !== null && (!current || current.revision !== expectedRevision)) {
        return { document: current ? clone(current) : document, conflict: true };
      }
      const saved: ProjectDocument = {
        ...clone(document),
        revision: (current?.revision ?? 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      documents.set(key, saved);
      return { document: clone(saved), conflict: false };
    },
    async deleteDocument(projectId: string, collection: DataCollection, resourceId: string): Promise<void> {
      documents.delete(docKey(projectId, collection, resourceId));
    },
  };

  return api;
}

export function requireDocumentPayload(document: ProjectDocument): ProjectDocument {
  if (!document.payload || typeof document.payload !== 'object') {
    throw new DataProviderError('Document payload must be an object.', 400, 'DOCUMENT_INVALID');
  }
  return document;
}
