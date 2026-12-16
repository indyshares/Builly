import { requireSession } from '../middleware/requireSession';
import {
  createConnection,
  deleteConnection,
  deleteDocument,
  GatewayDeps,
  getActiveConnection,
  listConnections,
  readDocuments,
  testConnection,
  writeDocument,
} from '../services/dataProviders/gateway';
import { PROVIDER_CAPABILITIES } from '../services/dataProviders/types';
import {
  DataProviderError,
  ProjectDocument,
  ProviderConfig,
} from '../services/dataProviders/types';
import {
  validateCollection,
  validateDocument,
  validateResourceId,
} from '../services/dataProviders/validation';
import { HierarchyServiceError } from '../services/workspaceHierarchyService';
import { WorkerEnv } from '../types';

function deps(env: WorkerEnv): GatewayDeps {
  return { env, repository: env.DATA_PROVIDER_REPO };
}

function errorJson(err: unknown): Response {
  if (err instanceof DataProviderError) {
    return Response.json(err.toSafeJson(), { status: err.status });
  }
  if (err instanceof HierarchyServiceError) {
    return Response.json({ error: err.message, code: err.code }, { status: err.status });
  }
  return Response.json(
    { error: 'The data provider request failed.', code: 'DATA_GATEWAY_INTERNAL_ERROR' },
    { status: 500 }
  );
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > 2_000_000) {
    throw new DataProviderError('The request body is too large.', 413, 'BODY_TOO_LARGE', false);
  }
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    throw new DataProviderError('The request body is not valid JSON.', 400, 'INVALID_JSON', false);
  }
}

function stringField(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  return typeof value === 'string' ? value : '';
}

export async function handleDataProviderRequest(
  request: Request,
  env: WorkerEnv,
  pathname: string
): Promise<Response | null> {
  const isConsole = pathname.startsWith('/api/console/data-connections');
  const isData = pathname.startsWith('/api/data/');
  if (!isConsole && !isData) return null;

  const { session, errorResponse } = await requireSession(request, env);
  if (errorResponse || !session) return errorResponse!;

  try {
    if (isConsole && pathname === '/api/console/data-connections/providers' && request.method === 'GET') {
      return Response.json({ providers: PROVIDER_CAPABILITIES });
    }

    if (isConsole && pathname === '/api/console/data-connections' && request.method === 'GET') {
      const projectId = new URL(request.url).searchParams.get('project_id') || '';
      return Response.json({ connections: await listConnections(deps(env), session, projectId) });
    }

    if (isConsole && pathname === '/api/console/data-connections/active' && request.method === 'GET') {
      const projectId = new URL(request.url).searchParams.get('project_id') || '';
      return Response.json({ connection: await getActiveConnection(deps(env), session, projectId) });
    }

    if (isConsole && pathname === '/api/console/data-connections' && request.method === 'POST') {
      const body = await readBody(request);
      const config: ProviderConfig = {
        provider: stringField(body, 'provider') as ProviderConfig['provider'],
        label: stringField(body, 'label'),
        endpointUrl: stringField(body, 'endpointUrl'),
        secret: typeof body.secret === 'string' ? body.secret : null,
        publishableKey: typeof body.publishableKey === 'string' ? body.publishableKey : null,
        connectorDatabase: body.connectorDatabase as ProviderConfig['connectorDatabase'],
      };
      const connection = await createConnection(deps(env), session, stringField(body, 'projectId'), config);
      return Response.json({ connection }, { status: 201 });
    }

    const testMatch = pathname.match(/^\/api\/console\/data-connections\/([^/]+)\/test$/);
    if (isConsole && testMatch && request.method === 'POST') {
      const result = await testConnection(deps(env), session, decodeURIComponent(testMatch[1]));
      return Response.json({ result });
    }

    const deleteMatch = pathname.match(/^\/api\/console\/data-connections\/([^/]+)$/);
    if (isConsole && deleteMatch && request.method === 'DELETE') {
      return Response.json(await deleteConnection(deps(env), session, decodeURIComponent(deleteMatch[1])));
    }

    const documentMatch = pathname.match(/^\/api\/data\/([^/]+)\/documents\/([^/]+)\/([^/]+)$/);
    const collectionMatch = pathname.match(/^\/api\/data\/([^/]+)\/documents$/);

    if (isData && collectionMatch && request.method === 'GET') {
      const projectId = decodeURIComponent(collectionMatch[1]);
      const collection = validateCollection(new URL(request.url).searchParams.get('collection') || '');
      const documents = await readDocuments(deps(env), session, projectId, collection);
      return Response.json({ documents });
    }

    if (isData && documentMatch) {
      const projectId = decodeURIComponent(documentMatch[1]);
      const collection = validateCollection(decodeURIComponent(documentMatch[2]));
      const resourceId = validateResourceId(decodeURIComponent(documentMatch[3]));

      if (request.method === 'GET') {
        const documents = await readDocuments(deps(env), session, projectId, collection, resourceId);
        return Response.json({ document: documents[0] ?? null });
      }

      if (request.method === 'PUT') {
        const body = await readBody(request);
        const document: ProjectDocument = validateDocument(body.document ?? body, projectId);
        const expectedHeader = request.headers.get('If-Match');
        const expectedRevision =
          expectedHeader && expectedHeader !== '*' && /^\d+$/.test(expectedHeader)
            ? Number(expectedHeader)
            : expectedHeader === '*'
            ? null
            : typeof body.expectedRevision === 'number'
            ? body.expectedRevision
            : null;
        const result = await writeDocument(deps(env), session, projectId, document, expectedRevision);
        return Response.json(result, {
          status: result.conflict ? 409 : 200,
          headers: { ETag: String(result.document.revision) },
        });
      }

      if (request.method === 'DELETE') {
        await deleteDocument(deps(env), session, projectId, collection, resourceId);
        return Response.json({ deleted: true, projectId, collection, resourceId });
      }
    }

    return Response.json({ error: 'Not Found', code: 'DATA_ROUTE_NOT_FOUND' }, { status: 404 });
  } catch (err) {
    return errorJson(err);
  }
}
