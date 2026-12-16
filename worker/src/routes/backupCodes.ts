import { database } from '../services/supabaseDb';
import { requireSession } from '../middleware/requireSession';
import { WorkerEnv } from '../types';

const CODE_COUNT = 10;
const RESET_WINDOW_SECONDS = 15 * 60;
const RESET_MAX_ATTEMPTS = 5;
const encoder = new TextEncoder();

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

function randomHex(size: number): string {
  return hex(crypto.getRandomValues(new Uint8Array(size)));
}

function displayCode(raw: string): string {
  return raw.toUpperCase().match(/.{1,4}/g)?.join('-') || raw.toUpperCase();
}

function normalizeCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase().replace(/^BUILLY-/, '').replace(/[-\s]/g, '');
  return /^[A-F0-9]{32}$/.test(normalized) ? normalized.toLowerCase() : null;
}

async function hmac(value: string, env: WorkerEnv): Promise<string> {
  const secret = env.BACKUP_CODE_PEPPER;
  if (!secret) throw new Error('Backup-code service is not configured.');
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value))));
}

function serviceConfig(env: WorkerEnv): { url: string; apiKey: string; adminJwt: string } | null {
  const url = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const apiKey = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '';
  const adminJwt = env.SUPABASE_SERVICE_ROLE_KEY ||
    (env.SUPABASE_SECRET_KEY?.startsWith('eyJ') ? env.SUPABASE_SECRET_KEY : '');
  return url && apiKey ? { url, apiKey, adminJwt } : null;
}

async function supabaseRequest(
  env: WorkerEnv,
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const config = serviceConfig(env);
  if (!config) throw new Error('Backup-code service is not configured.');
  const headers = new Headers(init.headers);
  headers.set('apikey', config.apiKey);
  if (config.adminJwt) headers.set('Authorization', `Bearer ${config.adminJwt}`);
  headers.set('Content-Type', 'application/json');
  return fetch(`${config.url}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(8000),
  });
}

async function callRpc<T>(env: WorkerEnv, name: string, body: Record<string, unknown>): Promise<T> {
  const response = await supabaseRequest(env, `/rest/v1/rpc/${name}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Supabase backup-code operation failed (${response.status}).`);
  return (await response.json()) as T;
}

function jsonError(message: string, status: number, code: string): Response {
  return Response.json({ error: message, code }, { status });
}

async function authenticatedUserId(request: Request, env: WorkerEnv): Promise<string | Response> {
  const { session, errorResponse } = await requireSession(request, env);
  if (errorResponse || !session) return errorResponse || jsonError('Sign-in required.', 401, 'UNAUTHORIZED');
  // sessionId is the verified Supabase Auth user UUID. ownerId may be a preserved legacy ID.
  return session.sessionId || session.ownerId;
}

async function allowResetAttempt(request: Request, env: WorkerEnv): Promise<boolean> {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const subjectHash = await hmac(`recovery-ip:${ip}`, env);
  const windowStart = Math.floor(Date.now() / (RESET_WINDOW_SECONDS * 1000)) * RESET_WINDOW_SECONDS;
  const result = await database(env).prepare(
    `INSERT INTO backup_code_rate_limits (subject_hash, window_start, attempts, updated_at)
     VALUES (?, ?, 1, ?)
     ON CONFLICT(subject_hash) DO UPDATE SET
       attempts = CASE WHEN backup_code_rate_limits.window_start = excluded.window_start
                       THEN backup_code_rate_limits.attempts + 1 ELSE 1 END,
       window_start = excluded.window_start,
       updated_at = excluded.updated_at
     RETURNING attempts`
  )
    .bind(subjectHash, windowStart, new Date().toISOString())
    .first<{ attempts: number }>();
  return Boolean(result && result.attempts <= RESET_MAX_ATTEMPTS);
}

export async function handleBackupCodeCount(request: Request, env: WorkerEnv): Promise<Response> {
  const userId = await authenticatedUserId(request, env);
  if (userId instanceof Response) return userId;
  try {
    const remaining = await callRpc<number>(env, 'count_account_backup_codes', { p_user_id: userId });
    return Response.json({ remaining: Math.max(0, Number(remaining) || 0), total: CODE_COUNT });
  } catch {
    return jsonError('Could not load account recovery codes.', 503, 'BACKUP_CODES_UNAVAILABLE');
  }
}

export async function handleRotateBackupCodes(request: Request, env: WorkerEnv): Promise<Response> {
  const userId = await authenticatedUserId(request, env);
  if (userId instanceof Response) return userId;
  try {
    const codes = Array.from({ length: CODE_COUNT }, () => randomHex(16));
    const hashes = await Promise.all(codes.map((code) => hmac(`backup-code:${code}`, env)));
    const count = await callRpc<number>(env, 'rotate_account_backup_codes', {
      p_user_id: userId,
      p_code_hashes: hashes,
    });
    if (Number(count) !== CODE_COUNT) {
      return jsonError('Could not create the complete recovery-code set.', 503, 'BACKUP_CODES_UNAVAILABLE');
    }
    return Response.json({
      userId,
      codes: codes.map(displayCode),
      count: CODE_COUNT,
      filename: `builly-backup-code-${userId}.txt`,
    });
  } catch {
    return jsonError('Could not create recovery codes. Please try again.', 503, 'BACKUP_CODES_UNAVAILABLE');
  }
}

export async function handleBackupCodePasswordReset(
  request: Request,
  env: WorkerEnv
): Promise<Response> {
  const genericFailure = () =>
    jsonError('Recovery failed. Check the code and password, or try again later.', 400, 'RECOVERY_FAILED');
  try {
    if (!serviceConfig(env)?.adminJwt) {
      return jsonError('Password recovery is not configured.', 503, 'RECOVERY_UNAVAILABLE');
    }
    if (!(await allowResetAttempt(request, env))) {
      return jsonError('Too many attempts. Try again in 15 minutes.', 429, 'RECOVERY_RATE_LIMITED');
    }
    const body = (await request.json()) as { backupCode?: unknown; newPassword?: unknown };
    const code = normalizeCode(body.backupCode);
    const password = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (!code || password.length < 12 || password.length > 128) return genericFailure();

    const codeHash = await hmac(`backup-code:${code}`, env);
    const reservation = randomHex(32);
    const reservationHash = await hmac(`reservation:${reservation}`, env);
    const userId = await callRpc<string | null>(env, 'reserve_account_backup_code', {
      p_code_hash: codeHash,
      p_reservation_hash: reservationHash,
    });
    if (!userId) return genericFailure();

    let passwordUpdated = false;
    try {
      const response = await supabaseRequest(env, `/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
        method: 'PUT',
        body: JSON.stringify({ password }),
      });
      passwordUpdated = response.ok;
    } finally {
      await callRpc<boolean>(env, 'finish_account_backup_code_recovery', {
        p_reservation_hash: reservationHash,
        p_succeeded: passwordUpdated,
      }).catch(() => false);
    }
    if (!passwordUpdated) return genericFailure();
    return Response.json({ ok: true, message: 'Password updated. Sign in using your new password.' });
  } catch {
    // Do not log codes, passwords, user ids, or upstream response bodies.
    return jsonError('Recovery service is temporarily unavailable.', 503, 'RECOVERY_UNAVAILABLE');
  }
}
