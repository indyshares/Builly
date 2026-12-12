import { buildConsoleApiUrl } from '../../config/apiConfig';
import { supabase } from './supabaseClient';

export interface BackupCodeStatus {
  remaining: number;
  total: number;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!supabase) throw new Error('Supabase Auth is not configured.');
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) throw new Error('Please sign in again.');
  const response = await fetch(buildConsoleApiUrl(path), {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      Authorization: `Bearer ${data.session.access_token}`,
      ...init.headers,
    },
    credentials: 'include',
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Account security request failed.');
  return payload as T;
}

export function getBackupCodeStatus(): Promise<BackupCodeStatus> {
  return request('/api/auth/backup-codes');
}

export function rotateBackupCodes(): Promise<{
  userId: string;
  codes: string[];
  count: number;
  filename: string;
}> {
  return request('/api/auth/backup-codes', { method: 'POST' });
}

export async function resetPasswordWithBackupCode(
  backupCode: string,
  newPassword: string
): Promise<void> {
  const response = await fetch(buildConsoleApiUrl('/api/auth/backup-codes/reset'), {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ backupCode, newPassword }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Password recovery failed.');
}
