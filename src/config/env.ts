import { CONSOLE_API_CONFIG } from './apiConfig';
import {
  SUPABASE_PUBLIC_URL,
  SUPABASE_PUBLISHABLE_KEY,
} from './supabasePublicConfig';

function cleanPublicEnv(val?: string): string {
  return typeof val === 'string' ? val.trim() : '';
}

const env = import.meta.env;

export const ENV_CONFIG = {
  appUrl:
    cleanPublicEnv(env.VITE_APP_URL) ||
    (typeof window !== 'undefined' ? window.location.origin : ''),
  googleOAuthClientId: cleanPublicEnv(env.VITE_GOOGLE_OAUTH_CLIENT_ID),
  supabaseUrl: cleanPublicEnv(env.VITE_SUPABASE_URL) || SUPABASE_PUBLIC_URL,
  supabasePublishableKey:
    cleanPublicEnv(env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY) ||
    SUPABASE_PUBLISHABLE_KEY,
  driveFolderName: cleanPublicEnv(env.VITE_INDYSHARES_DRIVE_FOLDER_NAME) || 'Builly',
  schemaVersion: cleanPublicEnv(env.VITE_INDYSHARES_SCHEMA_VERSION) || '2.0',
  // Console API origin.
  consoleApiBaseUrl: CONSOLE_API_CONFIG.origin,
  workerApiUrl: CONSOLE_API_CONFIG.origin,
  isWorkerConfigured: CONSOLE_API_CONFIG.isConfigured,
  isAuthConfigured:
    Boolean(cleanPublicEnv(env.VITE_SUPABASE_URL)) &&
    Boolean(cleanPublicEnv(env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY)),
  workerConfigError: CONSOLE_API_CONFIG.error?.message || null,
} as const;
