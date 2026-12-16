import type { AuthStore } from './services/buillyAuth';
import type { DataConnectionRepository } from './services/dataProviders/types';

export interface WorkerEnv {
  DB: D1Database;
  ASSETS?: Fetcher;
  WORKSPACE_LOCK?: DurableObjectNamespace;
  PUBLIC_ARTIFACTS?: R2Bucket;
  GOOGLE_OAUTH_CLIENT_ID: string;
  GOOGLE_OAUTH_CLIENT_SECRET: string;
  GOOGLE_OAUTH_REDIRECT_URI: string;
  TOKEN_ENCRYPTION_KEY: string;
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  /** Legacy JWT service_role key, required by the Supabase Auth Admin API until secret-key admin mutations are verified. */
  SUPABASE_SERVICE_ROLE_KEY?: string;
  BACKUP_CODE_PEPPER?: string;
  /** Gumroad product ids for the two Builly Cloud packages (monthly/yearly). */
  GUMROAD_PRODUCT_ID_MONTHLY?: string;
  GUMROAD_PRODUCT_ID_YEARLY?: string;
  /** Gumroad checkout URLs for the two Builly Cloud packages. */
  GUMROAD_MONTHLY_CHECKOUT_URL?: string;
  GUMROAD_YEARLY_CHECKOUT_URL?: string;
  /** Gumroad API token for https://api.gumroad.com/v2/... */
  GUMROAD_API_TOKEN?: string;
  /** Bearer secret for POST /api/internal/billing/reconcile. */
  CRON_SECRET?: string;
  ALLOWED_FRONTEND_ORIGINS?: string;
  /** Test seam only; production always uses the D1 adapter. */
  AUTH_STORE?: AuthStore;
  /** Test seam only; production always uses the Supabase data-provider repository. */
  DATA_PROVIDER_REPO?: DataConnectionRepository;
  /** Test seam: keep the injected D1 mock instead of the Supabase DB adapter. */
  SUPABASE_DB_ADAPTER?: boolean;
}

export interface VerifiedSession {
  ownerId: string;
  email: string;
  accountId?: string;
  sessionId?: string;
}

export interface StoredCredentialRow {
  owner_id: string;
  google_subject: string;
  google_oidc_sub: string;
  google_email: string;
  google_name: string;
  google_avatar: string;
  granted_scopes: string;
  encrypted_refresh_token: string;
  encryption_iv: string;
  status: string;
  created_at: string;
  updated_at: string;
}
