import { database } from '../services/supabaseDb';
import {
  createD1AuthStore,
  resolveBuillySession,
  syncTestTokenHash,
} from '../services/buillyAuth';
import { VerifiedSession, WorkerEnv } from '../types';

export const BUILLY_SESSION_COOKIE = 'builly_session';

/** Legacy cookie reader for backwards-compatible test fixtures only. */
export function readSessionCookie(request: Request): string | null {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === BUILLY_SESSION_COOKIE) {
      return decodeURIComponent(rest.join('=')) || null;
    }
  }
  return null;
}

function unauthorized(code: string, message: string, status = 401): Response {
  return Response.json({ error: message, code }, { status });
}

/**
 * Verifies Supabase sessions server-side with Supabase Auth's user endpoint.
 */
export async function requireSession(
  request: Request,
  env: WorkerEnv
): Promise<{ session?: VerifiedSession; errorResponse?: Response }> {
  const store = env.AUTH_STORE || createD1AuthStore(database(env));
  const bearer = request.headers.get('Authorization') || '';
  const match = bearer.match(/^Bearer\s+(.+)$/i);
  const cookieToken = env.AUTH_STORE ? readSessionCookie(request) : null;
  const token = match?.[1].trim() || cookieToken;
  if (!token) {
    return { errorResponse: unauthorized('MISSING_SESSION', 'Builly session is required.') };
  }

  try {
    if (env.AUTH_STORE) {
      const resolved = cookieToken && !match
        ? await resolveBuillySession(store, token)
        : await (async () => {
            const row = await store.getSession(syncTestTokenHash(token));
            const now = Date.now();
            return row && row.revokedAt === null && row.expiresAt > now && row.absoluteExpiresAt > now
              ? { accountId: row.accountId, sessionId: row.tokenHash, expiresAt: row.expiresAt }
              : null;
          })();
      if (!resolved) {
        return { errorResponse: unauthorized('INVALID_SESSION', 'Invalid or expired session.') };
      }
      const account = await store.getAccount(resolved.accountId);
      if (!account) {
        return { errorResponse: unauthorized('INVALID_SESSION', 'Invalid or expired session.') };
      }
      if (account.status !== 'active') {
        return { errorResponse: unauthorized('ACCOUNT_SUSPENDED', 'This Builly account is suspended.', 403) };
      }
      return {
        session: {
          ownerId: account.id,
          email: account.email,
          accountId: account.id,
          sessionId: resolved.sessionId,
        },
      };
    }

    const supabaseUrl = (env.SUPABASE_URL || '').replace(/\/+$/, '');
    const apiKey = env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || '';
    if (!supabaseUrl || !apiKey) {
      return { errorResponse: unauthorized('AUTH_NOT_CONFIGURED', 'Supabase Auth is not configured.', 503) };
    }
    const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: apiKey, Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      return { errorResponse: unauthorized('INVALID_SESSION', 'Invalid or expired Supabase session.') };
    }
    const user = await response.json() as {
      id?: string;
      email?: string;
      identities?: Array<{ provider?: string; id?: string }>;
    };
    if (!user.id) {
      return { errorResponse: unauthorized('INVALID_SESSION', 'Invalid Supabase user.') };
    }

    // Preserve previous Builly ownership for the same linked Google identity.
    // This deliberately never links users by email.
    let ownerId = user.id;
    const googleIdentity = user.identities?.find((identity) => identity.provider === 'google' && identity.id);
    if (googleIdentity?.id) {
      const legacy = await database(env).prepare(
        'SELECT account_id FROM external_identities WHERE provider = ? AND subject = ? LIMIT 1'
      ).bind('google', googleIdentity.id).first<{ account_id: string }>();
      if (legacy?.account_id) ownerId = legacy.account_id;
    }
    return {
      session: {
        ownerId,
        email: user.email || '',
        accountId: ownerId,
        sessionId: user.id,
      },
    };
  } catch {
    // Fail closed: a storage error must never authenticate a request.
    return { errorResponse: unauthorized('INVALID_SESSION', 'Invalid or expired Builly session.') };
  }
}
