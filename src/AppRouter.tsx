import React, { useState } from 'react';
import { Loader2, Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import App from './App';
import { AuthProvider, useAuth } from './features/identity/AuthContext';
import { ConsolePage } from './pages/ConsolePage';
import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/LoginPage';
import { PublicSiteRuntimePage } from './pages/PublicSiteRuntimePage';
import { DatabaseSetupPage } from './pages/DatabaseSetupPage';
import { PrivacyPolicyPage } from './pages/PrivacyPolicyPage';
import { TermsOfServicePage } from './pages/TermsOfServicePage';
import { AccountSecurityPage } from './pages/AccountSecurityPage';
import { BillingPage } from './pages/BillingPage';
import { BackupCodeRecoveryPage } from './pages/BackupCodeRecoveryPage';
import { BuillyLogo } from './components/common/BuillyLogo';
import { loadActiveProjectContext } from './services/storageService';
import {
  buildConsoleUrl,
  buildLoginUrl,
  parseBuilderProjectParams,
  useAppRouter,
} from './utils/routes';

const RouterContent: React.FC = () => {
  const { t } = useTranslation();
  const { route, navigate } = useAppRouter();
  const { status, isConfigured, owner, accessToken, signOut, backupCodesRemaining } = useAuth();
  const [allowUnconfiguredLocalPreview, setAllowUnconfiguredLocalPreview] = useState(false);

  if (route.kind === 'public-site' && route.siteSlug) {
    return (
      <PublicSiteRuntimePage
        siteSlug={route.siteSlug}
        initialSubPath={route.sitePagePath || '/'}
        onNavigate={navigate}
      />
    );
  }

  if (route.kind === 'privacy') {
    return <PrivacyPolicyPage onNavigate={navigate} />;
  }

  if (route.kind === 'terms') {
    return <TermsOfServicePage onNavigate={navigate} />;
  }

  if (route.kind === 'landing') {
    return <LandingPage onNavigate={navigate} />;
  }

  if (route.kind === 'login') {
    const params = new URLSearchParams(route.search);
    const returnTo = params.get('returnTo') || '/console';
    return (
      <LoginPage
        mode="login"
        returnTo={returnTo}
        onNavigate={navigate}
        onEnterLocalPreview={
          !isConfigured
            ? () => {
                setAllowUnconfiguredLocalPreview(true);
                navigate('/builder');
              }
            : undefined
        }
      />
    );
  }

  if (route.kind === 'auth-callback') {
    return <LoginPage mode="callback" onNavigate={navigate} />;
  }

  if (route.kind === 'account-recovery') {
    return <BackupCodeRecoveryPage onNavigate={navigate} />;
  }

  if (status === 'authenticated' && backupCodesRemaining === 0 && route.kind !== 'account') {
    return (
      <div role="dialog" aria-modal="true" aria-labelledby="backup-code-setup-title" className="fixed inset-0 z-[100] bg-[#211B2E]/55 flex items-center justify-center p-4">
        <section className="max-w-md w-full rounded-2xl bg-white p-6 shadow-2xl space-y-4">
          <div className="text-xs uppercase tracking-wide text-[#6C2CEB] font-bold">Account recovery</div>
          <h2 id="backup-code-setup-title" className="text-xl font-semibold text-[#211B2E]">Create your backup codes</h2>
          <p className="text-sm text-[#574F6B]">You have no unused backup codes. Create and download a new set of 10 codes to recover your password if you lose access.</p>
          <button type="button" onClick={() => navigate('/account/security')} className="w-full min-h-11 rounded-lg bg-[#6C2CEB] text-white font-semibold">
            Create and download codes
          </button>
        </section>
      </div>
    );
  }

  if (route.kind === 'account') {
    if (status === 'loading') {
      return <div className="min-h-screen flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-[#6C2CEB]" /></div>;
    }
    if (status !== 'authenticated') {
      return <LoginPage mode="login" returnTo={route.fullPath} onNavigate={navigate} />;
    }
    return route.pathname === '/account/billing' ? (
      <BillingPage onNavigate={navigate} />
    ) : (
      <AccountSecurityPage onNavigate={navigate} />
    );
  }

  if (route.kind === 'console') {
    if (status === 'loading') {
      return (
        <div className="min-h-screen bg-[#F7F6FA] text-[#211B2E] flex flex-col items-center justify-center gap-4 p-6">
          <BuillyLogo variant="full" size="lg" theme="light" />
          <div className="flex items-center gap-3 text-sm font-medium">
            <Loader2 className="w-5 h-5 text-[#6C2CEB] animate-spin" />
            <span>{t('router.restoringOwner')}</span>
          </div>
        </div>
      );
    }

    if (status !== 'authenticated') {
      return (
        <LoginPage
          mode="login"
          returnTo={route.fullPath}
          protectedBuilderNotice
          onNavigate={navigate}
          onEnterLocalPreview={
            !isConfigured
              ? () => {
                  setAllowUnconfiguredLocalPreview(true);
                  navigate('/builder');
                }
              : undefined
          }
        />
      );
    }

    return <ConsolePage pathname={route.pathname} onNavigate={navigate} />;
  }

  if (route.kind === 'workspace') {
    if (status === 'loading') {
      return (
        <div className="min-h-screen bg-[#F7F6FA] text-[#211B2E] flex flex-col items-center justify-center gap-4 p-6">
          <BuillyLogo variant="full" size="lg" theme="light" />
          <div className="flex items-center gap-3 text-sm font-medium">
            <Loader2 className="w-5 h-5 text-[#6C2CEB] animate-spin" />
            <span>{t('router.restoringOwner')}</span>
          </div>
        </div>
      );
    }

    if (status !== 'authenticated') {
      return (
        <LoginPage
          mode="login"
          returnTo="/workspace"
          protectedBuilderNotice
          onNavigate={navigate}
          onEnterLocalPreview={
            !isConfigured
              ? () => {
                  setAllowUnconfiguredLocalPreview(true);
                  navigate('/builder');
                }
              : undefined
          }
        />
      );
    }

    return <DatabaseSetupPage onNavigate={navigate} />;
  }

  // Protected Visual Builder route (/builder, /editor, /app, or legacy ?page=...)
  if (status === 'loading') {
    return (
      <div className="min-h-screen bg-[#F7F6FA] text-[#211B2E] flex flex-col items-center justify-center gap-4 p-6">
        <BuillyLogo variant="full" size="lg" theme="light" />
        <div className="flex items-center gap-3 text-sm font-medium">
          <Loader2 className="w-5 h-5 text-[#6C2CEB] animate-spin" />
          <span>{t('router.restoringBuilder')}</span>
        </div>
      </div>
    );
  }

  // When Builly auth is configured, strictly require an authenticated owner session
  if (isConfigured && status !== 'authenticated') {
    return (
      <LoginPage
        mode="login"
        returnTo={route.fullPath}
        protectedBuilderNotice
        onNavigate={navigate}
      />
    );
  }

  // When Builly auth is not configured, show honest setup gate unless user explicitly chooses local draft preview
  if (!isConfigured && !allowUnconfiguredLocalPreview) {
    return (
      <LoginPage
        mode="login"
        returnTo={route.fullPath}
        protectedBuilderNotice
        onNavigate={navigate}
        onEnterLocalPreview={() => setAllowUnconfiguredLocalPreview(true)}
      />
    );
  }

  const builderQuery = parseBuilderProjectParams(route.search, route.pathname);
  const storedProjectCtx = loadActiveProjectContext();
  const effectiveOrgId = builderQuery.orgId || storedProjectCtx?.orgId;
  const effectiveProjectId = builderQuery.projectId || storedProjectCtx?.projectId;
  const projectContext =
    effectiveOrgId || effectiveProjectId
      ? {
          orgId: effectiveOrgId,
          projectId: effectiveProjectId,
          orgName:
            storedProjectCtx?.orgId === effectiveOrgId ? storedProjectCtx?.orgName : undefined,
          projectName:
            storedProjectCtx?.projectId === effectiveProjectId
              ? storedProjectCtx?.projectName
              : undefined,
        }
      : null;
  const initialPanel = new URLSearchParams(route.search || '').get('panel');

  return (
    <div className="relative h-[100dvh] w-full flex flex-col">
      {!isConfigured && allowUnconfiguredLocalPreview && (
        <div
          role="status"
          className="bg-[#211B2E] text-[#F7F6FA] px-4 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2 shrink-0"
        >
          <div className="flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-[#C4B5FD] shrink-0" />
            <span>{t('router.localDraftBanner')}</span>
          </div>
          <button
            type="button"
            onClick={() => navigate(buildLoginUrl(route.fullPath))}
            className="text-[#C4B5FD] hover:underline font-semibold whitespace-nowrap"
          >
            {t('router.setupGuide')}
          </button>
        </div>
      )}
      <div className="flex-1 min-h-0">
        <App
          buillyOwner={owner}
          workerSessionToken={accessToken}
          projectContext={projectContext}
          initialPanel={initialPanel}
          onNavigateConsole={() =>
            navigate(
              buildConsoleUrl({
                orgId: effectiveOrgId,
                projectId: effectiveProjectId,
              })
            )
          }
          onNavigateLanding={() => navigate('/')}
          onOpenWorkspaceConnect={() => navigate('/workspace')}
          onOpenRuntimeRoute={(path) => navigate(path)}
          onSignOutOwner={
            owner
              ? async () => {
                  await signOut();
                  navigate('/', { replace: true });
                }
              : undefined
          }
        />
      </div>
    </div>
  );
};

export const AppRouter: React.FC = () => {
  return (
    <AuthProvider>
      <RouterContent />
    </AuthProvider>
  );
};
