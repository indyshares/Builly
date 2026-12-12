import { describe, expect, it } from 'vitest';
import worker from '../index';
import { createMemoryAuthStore } from '../services/buillyAuth';
import { WorkerEnv } from '../types';

const previewOrigin =
  'https://ais-dev-23qkbpzwvt2s7cbjwggmnu-387986117290.asia-southeast1.run.app';

function env(): WorkerEnv {
  return {
    DB: {} as any,
    GOOGLE_OAUTH_CLIENT_ID: '',
    GOOGLE_OAUTH_CLIENT_SECRET: '',
    GOOGLE_OAUTH_REDIRECT_URI: '',
    GOOGLE_WORKSPACE_SCOPES: '',
    TOKEN_ENCRYPTION_KEY: '',
    ALLOWED_FRONTEND_ORIGINS: `https://builly.indyshares.com,${previewOrigin}`,
    AUTH_STORE: createMemoryAuthStore(),
  };
}

describe('Worker CORS', () => {
  it('allows the configured Cloud Run preview for credentialed session requests', async () => {
    const response = await worker.fetch(
      new Request('https://builly-project.mycloudsfireworks.workers.dev/api/auth/session', {
        headers: { Origin: previewOrigin },
      }),
      env()
    );

    expect(response.status).toBe(401);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(previewOrigin);
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBe('true');
    expect(response.headers.get('Vary')).toBe('Origin');
  });

  it('does not reflect unconfigured origins', async () => {
    const response = await worker.fetch(
      new Request('https://builly-project.mycloudsfireworks.workers.dev/api/auth/session', {
        headers: { Origin: 'https://untrusted.example' },
      }),
      env()
    );

    expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});
