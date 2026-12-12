import { describe, expect, it } from 'vitest';
import { ENV_CONFIG } from '../env';

describe('public app configuration', () => {
  it('has Supabase public defaults so production builds do not silently disable auth', () => {
    expect(ENV_CONFIG.supabaseUrl).toMatch(/^https:\/\/[a-z0-9-]+\.supabase\.co$/);
    expect(ENV_CONFIG.supabasePublishableKey).toMatch(/^sb_publishable_/);
    expect(ENV_CONFIG.isAuthConfigured).toBe(true);
  });
});
