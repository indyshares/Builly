import { createClient } from '@supabase/supabase-js';
import { ENV_CONFIG } from '../../config/env';

export const supabase = ENV_CONFIG.supabaseUrl && ENV_CONFIG.supabasePublishableKey
  ? createClient(ENV_CONFIG.supabaseUrl, ENV_CONFIG.supabasePublishableKey, {
      auth: {
        autoRefreshToken: true,
        detectSessionInUrl: true,
        persistSession: true,
        flowType: 'pkce',
      },
    })
  : null;
