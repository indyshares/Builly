import { useCallback, useEffect, useRef, useState } from 'react';
import {
  dataProviderApiClient,
  DataConnectionRecord,
  ProjectDocument,
} from './dataProviderApiClient';

export type SiteDocumentSyncResult = 'saved' | 'conflict' | 'skipped' | 'error';

export interface ProjectDataProviderBridge {
  active: DataConnectionRecord | null;
  revision: number | null;
  ready: boolean;
  saveSiteDocument: (projectId: string, site: unknown) => Promise<SiteDocumentSyncResult>;
}

/**
 * Loads and saves the Builder site document through the project's active
 * provider. localStorage remains a per-device cache, never a provider fallback.
 */
export function useProjectDataProvider(
  projectId: string | null | undefined,
  onRemoteDocument?: (document: ProjectDocument) => void
): ProjectDataProviderBridge {
  const [active, setActive] = useState<DataConnectionRecord | null>(null);
  const [revision, setRevision] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const activeRef = useRef<DataConnectionRecord | null>(null);
  const revisionRef = useRef<number | null>(null);
  const callbackRef = useRef(onRemoteDocument);
  callbackRef.current = onRemoteDocument;

  useEffect(() => {
    let cancelled = false;
    const reset = () => {
      activeRef.current = null;
      revisionRef.current = null;
      setActive(null);
      setRevision(null);
      setReady(true);
    };

    if (!projectId) {
      reset();
      return;
    }

    setReady(false);
    void (async () => {
      try {
        const { connection } = await dataProviderApiClient.getActiveConnection(projectId);
        if (cancelled) return;
        if (!connection || connection.provider === 'legacy_drive_sheets') {
          reset();
          return;
        }
        const { document } = await dataProviderApiClient.readDocument(projectId, 'site', 'default');
        if (cancelled) return;
        activeRef.current = connection;
        revisionRef.current = document?.revision ?? null;
        setActive(connection);
        setRevision(document?.revision ?? null);
        setReady(true);
        if (document?.payload) callbackRef.current?.(document);
      } catch {
        if (!cancelled) reset();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const saveSiteDocument = useCallback(
    async (targetProjectId: string, site: unknown): Promise<SiteDocumentSyncResult> => {
      const connection = activeRef.current;
      if (!connection || connection.provider === 'legacy_drive_sheets') return 'skipped';
      if (!targetProjectId || targetProjectId !== projectId) return 'skipped';
      try {
        const result = await dataProviderApiClient.writeDocument(
          targetProjectId,
          'site',
          'default',
          site,
          revisionRef.current
        );
        if (result.conflict) return 'conflict';
        revisionRef.current = result.document.revision;
        setRevision(result.document.revision);
        return 'saved';
      } catch {
        return 'error';
      }
    },
    [projectId]
  );

  return { active, revision, ready, saveSiteDocument };
}
