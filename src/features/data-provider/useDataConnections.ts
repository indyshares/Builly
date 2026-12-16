import { useCallback, useEffect, useState } from 'react';
import {
  dataProviderApiClient,
  DataConnectionRecord,
  DataProviderApiError,
  ProviderCapability,
  ProviderConfigInput,
  ProviderTestResult,
} from './dataProviderApiClient';

export interface UseDataConnectionsResult {
  providers: ProviderCapability[];
  connections: DataConnectionRecord[];
  active: DataConnectionRecord | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  notice: string | null;
  refresh: () => Promise<void>;
  connect: (config: ProviderConfigInput) => Promise<boolean>;
  test: (connectionId: string) => Promise<ProviderTestResult | null>;
  disconnect: (connectionId: string) => Promise<boolean>;
  clearNotice: () => void;
}

function describe(err: unknown): string {
  if (err instanceof DataProviderApiError) {
    if (err.code === 'NO_ACTIVE_CONNECTION') return 'No database provider is active for this project.';
    if (err.code === 'PROVIDER_UNSUPPORTED') return 'That database provider is not supported.';
    if (err.code === 'CONNECTION_SECRET_MISSING') return 'This connection needs to be set up again.';
    return err.message;
  }
  return err instanceof Error ? err.message : 'The database connection request failed.';
}

export function useDataConnections(projectId: string | null): UseDataConnectionsResult {
  const [providers, setProviders] = useState<ProviderCapability[]>([]);
  const [connections, setConnections] = useState<DataConnectionRecord[]>([]);
  const [active, setActive] = useState<DataConnectionRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!projectId) {
      setProviders([]);
      setConnections([]);
      setActive(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [providerResult, connectionResult, activeResult] = await Promise.all([
        dataProviderApiClient.listProviders(),
        dataProviderApiClient.listConnections(projectId),
        dataProviderApiClient.getActiveConnection(projectId),
      ]);
      setProviders(providerResult.providers);
      setConnections(connectionResult.connections);
      setActive(activeResult.connection);
    } catch (err) {
      setError(describe(err));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const connect = useCallback(
    async (config: ProviderConfigInput): Promise<boolean> => {
      if (!projectId) return false;
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const result = await dataProviderApiClient.createConnection(projectId, config);
        await refresh();
        setNotice(`Connected ${result.connection.label}.`);
        return true;
      } catch (err) {
        setError(describe(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [projectId, refresh]
  );

  const test = useCallback(async (connectionId: string): Promise<ProviderTestResult | null> => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await dataProviderApiClient.testConnection(connectionId);
      setNotice(result.result.detail);
      await refresh();
      return result.result;
    } catch (err) {
      setError(describe(err));
      await refresh().catch(() => undefined);
      return null;
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  const disconnect = useCallback(
    async (connectionId: string): Promise<boolean> => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        await dataProviderApiClient.deleteConnection(connectionId);
        await refresh();
        setNotice('Database connection removed. Existing data was not deleted.');
        return true;
      } catch (err) {
        setError(describe(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [refresh]
  );

  return {
    providers,
    connections,
    active,
    loading,
    busy,
    error,
    notice,
    refresh,
    connect,
    test,
    disconnect,
    clearNotice: () => setNotice(null),
  };
}
