import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ENV_CONFIG } from '../../config/env';
import {
  BuillyOwnerIdentity,
  deriveOwnerFromSupabaseUser,
  signInWithGoogleIdentity,
  signInWithPasswordIdentity,
  signUpWithPasswordIdentity,
  signOutBuillyIdentity,
} from './authService';
import { supabase } from './supabaseClient';
import { buildConsoleApiUrl } from '../../config/apiConfig';

export type AuthStatus = 'loading' | 'unconfigured' | 'signed_out' | 'authenticated' | 'error';

interface LightweightSession {
  user: { id: string; email?: string };
}

export interface AuthContextValue {
  status: AuthStatus;
  isConfigured: boolean;
  owner: BuillyOwnerIdentity | null;
  session: LightweightSession | null;
  /** Supabase access token, sent as a Bearer token to the Worker. */
  accessToken: string | null;
  error: string | null;
  isBusy: boolean;
  signInWithGoogle: (returnTo?: string) => Promise<void>;
  signInWithPassword: (email: string, password: string) => Promise<void>;
  signUpWithPassword: (email: string, password: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<void>;
  clearError: () => void;
  backupCodesRemaining: number | null;
  refreshBackupCodeStatus: (accessToken?: string) => Promise<number | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isConfigured = ENV_CONFIG.isAuthConfigured;
  const [status, setStatus] = useState<AuthStatus>(() => (isConfigured ? 'loading' : 'unconfigured'));
  const [session, setSession] = useState<LightweightSession | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [owner, setOwner] = useState<BuillyOwnerIdentity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [backupCodesRemaining, setBackupCodesRemaining] = useState<number | null>(null);

  const refreshBackupCodeStatus = useCallback(async (tokenOverride?: string): Promise<number | null> => {
    const { data } = tokenOverride
      ? { data: { session: { access_token: tokenOverride } } }
      : await supabase?.auth.getSession() ?? { data: { session: null } };
    if (!data.session?.access_token) {
      setBackupCodesRemaining(null);
      return null;
    }
    try {
      const response = await fetch(buildConsoleApiUrl('/api/auth/backup-codes'), {
        headers: { Authorization: `Bearer ${data.session.access_token}` },
        credentials: 'include',
      });
      if (!response.ok) return null;
      const result = await response.json() as { remaining?: number };
      const remaining = Math.max(0, Number(result.remaining) || 0);
      setBackupCodesRemaining(remaining);
      return remaining;
    } catch {
      return null;
    }
  }, []);

  const applySession = useCallback(
    (nextSession: Session | null) => {
      if (nextSession?.user) {
        setSession({ user: { id: nextSession.user.id, email: nextSession.user.email } });
        setAccessToken(nextSession.access_token);
        setOwner(deriveOwnerFromSupabaseUser(nextSession.user));
        setStatus('authenticated');
        setError(null);
        void refreshBackupCodeStatus(nextSession.access_token);
      } else {
        setSession(null);
        setAccessToken(null);
        setOwner(null);
        setBackupCodesRemaining(null);
        setStatus(isConfigured ? 'signed_out' : 'unconfigured');
      }
    },
    [isConfigured, refreshBackupCodeStatus]
  );

  const refreshSession = useCallback(async () => {
    if (!isConfigured) {
      setStatus('unconfigured');
      return;
    }
    setIsBusy(true);
    try {
      if (!supabase) {
        setStatus('unconfigured');
        return;
      }
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      applySession(data.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restore session.');
      setStatus('error');
    } finally {
      setIsBusy(false);
    }
  }, [applySession, isConfigured]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  useEffect(() => {
    if (!supabase) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      applySession(nextSession);
    });
    return () => subscription.unsubscribe();
  }, [applySession]);

  const signInWithGoogle = useCallback(async (returnTo = '/console') => {
    setError(null);
    setIsBusy(true);
    try {
      await signInWithGoogleIdentity(returnTo);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to initiate Google Sign-In.';
      setError(message);
      setIsBusy(false);
      throw err;
    }
  }, []);

  const signOut = useCallback(async () => {
    setError(null);
    setIsBusy(true);
    try {
      await signOutBuillyIdentity();
      applySession(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sign out.');
    } finally {
      setIsBusy(false);
    }
  }, [applySession]);

  const signInWithPassword = useCallback(async (email: string, password: string) => {
    setError(null);
    setIsBusy(true);
    try {
      await signInWithPasswordIdentity(email, password);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sign-in failed.';
      setError(message);
      throw err;
    } finally {
      setIsBusy(false);
    }
  }, []);

  const signUpWithPassword = useCallback(async (email: string, password: string) => {
    setError(null);
    setIsBusy(true);
    try {
      return await signUpWithPasswordIdentity(email, password);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sign-up failed.';
      setError(message);
      throw err;
    } finally {
      setIsBusy(false);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        status,
        isConfigured,
        owner,
        session,
        accessToken,
        error,
        isBusy,
        signInWithGoogle,
        signInWithPassword,
        signUpWithPassword,
        signOut,
        refreshSession,
        clearError: () => setError(null),
        backupCodesRemaining,
        refreshBackupCodeStatus,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
