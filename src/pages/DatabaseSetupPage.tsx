import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Cloud,
  Database,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BuillyLogo } from '../components/common/BuillyLogo';
import { LanguageSwitcher } from '../components/common/LanguageSwitcher';
import { useAuth } from '../features/identity/AuthContext';
import { loadActiveProjectContext } from '../services/storageService';
import {
  ConnectorDatabase,
  DataProviderKind,
  ProviderCapability,
  ProviderConfigInput,
} from '../features/data-provider/dataProviderApiClient';
import { useDataConnections } from '../features/data-provider/useDataConnections';

interface DatabaseSetupPageProps {
  onNavigate: (to: string, options?: { replace?: boolean }) => void;
}

interface ConnectFormState {
  label: string;
  endpointUrl: string;
  secret: string;
  publishableKey: string;
  connectorDatabase: ConnectorDatabase;
}

const emptyForm: ConnectFormState = {
  label: '',
  endpointUrl: '',
  secret: '',
  publishableKey: '',
  connectorDatabase: 'sqlite',
};

const providerTitleKeys: Partial<Record<DataProviderKind, string>> = {
  builly_cloud: 'databaseSetup.cloudTitle',
  byo_supabase: 'databaseSetup.byoTitle',
  byo_cloudflare: 'databaseSetup.cloudflareTitle',
  byo_connector: 'databaseSetup.connectorTitle',
  legacy_drive_sheets: 'databaseSetup.legacyTitle',
};

const providerNoteKeys: Partial<Record<DataProviderKind, string>> = {
  builly_cloud: 'databaseSetup.noteCloud',
  byo_supabase: 'databaseSetup.noteSupabase',
  byo_cloudflare: 'databaseSetup.noteCloudflare',
  byo_connector: 'databaseSetup.noteConnector',
  legacy_drive_sheets: 'databaseSetup.noteLegacy',
};

const providerIcon: Record<DataProviderKind, React.ReactNode> = {
  builly_cloud: <Cloud className="w-5 h-5" />,
  byo_supabase: <Database className="w-5 h-5" />,
  byo_cloudflare: <Cloud className="w-5 h-5" />,
  byo_connector: <HardDrive className="w-5 h-5" />,
  legacy_drive_sheets: <Database className="w-5 h-5" />,
};

export const DatabaseSetupPage: React.FC<DatabaseSetupPageProps> = ({ onNavigate }) => {
  const { t } = useTranslation();
  const { status, owner } = useAuth();

  const projectId = useMemo(() => {
    const fromQuery = new URLSearchParams(window.location.search).get('project_id')?.trim();
    return fromQuery || loadActiveProjectContext()?.projectId || null;
  }, []);

  return (
    <div className="min-h-screen bg-[#F7F6FA] text-[#211B2E] flex flex-col">
      <header className="px-4 sm:px-6 lg:px-8 h-16 border-b border-[#211B2E]/10 flex items-center justify-between gap-4">
        <a
          href="/"
          onClick={(event) => {
            event.preventDefault();
            onNavigate('/');
          }}
          className="inline-flex items-center"
        >
          <BuillyLogo mode="responsive" theme="light" />
        </a>
        <div className="flex items-center gap-2.5">
          <LanguageSwitcher size="sm" />
          <button
            type="button"
            onClick={() => onNavigate('/console')}
            className="min-h-[40px] px-4 py-2 rounded-lg bg-[#6C2CEB] hover:bg-[#5920CB] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-4 h-4" />
            {t('navigation.console')}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-10 space-y-7">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#6C2CEB]">
            <Database className="w-4 h-4" />
            {t('databaseSetup.eyebrow')}
          </div>
          <h1 className="font-['Outfit',sans-serif] text-2xl sm:text-3xl font-semibold">
            {t('databaseSetup.title')}
          </h1>
          <p className="text-sm sm:text-base text-[#4A435C] leading-relaxed">
            {t('databaseSetup.subtitle')}
          </p>
        </div>

        {status === 'authenticated' && owner && (
          <section className="rounded-2xl border border-[#211B2E]/10 bg-white p-5 sm:p-6 flex flex-wrap items-center gap-3">
            {owner.avatarUrl ? (
              <img
                src={owner.avatarUrl}
                alt=""
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-full object-cover border border-[#211B2E]/15"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-[#211B2E] text-white font-semibold flex items-center justify-center">
                {owner.displayName.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#6C2CEB]">
                <ShieldCheck className="w-3.5 h-3.5" />
                {t('databaseSetup.identityTitle')}
              </div>
              <div className="text-sm font-semibold truncate">{owner.displayName || owner.email}</div>
              <div className="text-xs text-[#574F6B] truncate">{owner.email}</div>
            </div>
            <CheckCircle2 className="w-5 h-5 text-emerald-600" aria-label={t('databaseSetup.identityReady')} />
          </section>
        )}

        {!projectId ? (
          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 sm:p-6 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-950">
              <AlertCircle className="w-4 h-4" />
              {t('databaseSetup.projectRequiredTitle')}
            </div>
            <p className="text-sm text-amber-900 leading-relaxed">
              {t('databaseSetup.projectRequiredDesc')}
            </p>
            <button
              type="button"
              onClick={() => onNavigate('/console')}
              className="min-h-[40px] px-4 rounded-lg bg-[#211B2E] text-white text-sm font-semibold inline-flex items-center gap-2"
            >
              {t('databaseSetup.openConsole')}
              <ArrowRight className="w-4 h-4" />
            </button>
          </section>
        ) : (
          <DatabaseSetupForProject
            projectId={projectId}
            onNavigate={onNavigate}
          />
        )}
      </main>
    </div>
  );
};

function DatabaseSetupForProject({
  projectId,
  onNavigate,
}: {
  projectId: string;
  onNavigate: (to: string, options?: { replace?: boolean }) => void;
}) {
  const { t } = useTranslation();
  const state = useDataConnections(projectId);
  const [openProvider, setOpenProvider] = useState<DataProviderKind | null>(null);
  const [form, setForm] = useState<ConnectFormState>(emptyForm);

  const startConnect = (capability: ProviderCapability) => {
    setOpenProvider((current) => (current === capability.provider ? null : capability.provider));
    setForm({
      ...emptyForm,
      label: capability.label,
      connectorDatabase: capability.allowedDatabases?.[0] ?? 'sqlite',
    });
  };

  const submitConnect = async (capability: ProviderCapability) => {
    const config: ProviderConfigInput = {
      provider: capability.provider,
      label: form.label.trim() || capability.label,
      endpointUrl: capability.requiresEndpoint ? form.endpointUrl.trim() : null,
      secret: capability.requiresSecret ? form.secret : null,
      publishableKey: capability.provider === 'byo_supabase' && form.publishableKey.trim()
        ? form.publishableKey.trim()
        : null,
      connectorDatabase: capability.allowedDatabases ? form.connectorDatabase : null,
    };
    const ok = await state.connect(config);
    // Never keep a submitted secret in browser state.
    setForm((current) => ({ ...current, secret: '', publishableKey: '' }));
    if (ok) setOpenProvider(null);
  };

  return (
    <>
      {state.error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{state.error}</span>
        </div>
      )}
      {state.notice && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{state.notice}</span>
        </div>
      )}

      <section className="rounded-2xl border border-[#211B2E]/10 bg-white p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-[#6C2CEB]">{t('databaseSetup.currentProvider')}</div>
            <div className="text-sm text-[#4A435C] font-mono mt-0.5">{projectId}</div>
          </div>
          {state.active ? (
            <span className="inline-flex rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
              {t('databaseSetup.statusActive')}
            </span>
          ) : (
            <span className="inline-flex rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
              {t('databaseSetup.statusNone')}
            </span>
          )}
        </div>
        {state.active && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#211B2E]/10 pt-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate">{state.active.label}</div>
              <div className="text-xs text-[#574F6B] truncate">
                {state.active.provider}
                {state.active.endpointUrl ? ` · ${state.active.endpointUrl}` : ''}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={state.busy}
                onClick={() => void state.test(state.active!.connectionId)}
                className="min-h-[36px] px-3 rounded-lg border border-[#211B2E]/15 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {t('databaseSetup.testBtn')}
              </button>
              <button
                type="button"
                disabled={state.busy}
                onClick={() => void state.disconnect(state.active!.connectionId)}
                className="min-h-[36px] px-3 rounded-lg border border-red-200 text-xs font-semibold text-red-800 inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {t('databaseSetup.disconnectBtn')}
              </button>
            </div>
          </div>
        )}
      </section>

      {state.loading ? (
        <div className="rounded-2xl border border-[#211B2E]/10 bg-white p-6 flex items-center gap-3 text-sm text-[#4A435C]">
          <Loader2 className="w-4 h-4 animate-spin text-[#6C2CEB]" />
          {t('databaseSetup.loading')}
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {state.providers.map((capability) => {
            const titleKey = providerTitleKeys[capability.provider];
            const title = titleKey ? t(titleKey) : capability.label;
            const isOpen = openProvider === capability.provider;
            const noteKey = providerNoteKeys[capability.provider];
            return (
              <section key={capability.provider} className="rounded-2xl border border-[#211B2E]/10 bg-white p-5 sm:p-6 space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-violet-50 text-[#6C2CEB] flex items-center justify-center shrink-0">
                    {providerIcon[capability.provider]}
                  </div>
                  <div className="space-y-1 min-w-0">
                    <h2 className="text-base font-semibold">{title}</h2>
                    <span
                      className={`inline-flex rounded-full px-2 py-1 text-[11px] font-semibold ${
                        capability.available
                          ? 'bg-emerald-50 text-emerald-800'
                          : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {capability.available
                        ? t('databaseSetup.available')
                        : t('databaseSetup.comingSoon')}
                    </span>
                  </div>
                </div>
                <p className="text-sm text-[#4A435C] leading-relaxed">
                  {noteKey ? t(noteKey) : capability.note}
                </p>

                {capability.available && (
                  <>
                    {!isOpen ? (
                      <button
                        type="button"
                        onClick={() => startConnect(capability)}
                        className="w-full min-h-[42px] rounded-lg bg-[#6C2CEB] hover:bg-[#5920CB] text-sm font-semibold text-white"
                      >
                        {capability.provider === 'builly_cloud'
                          ? t('databaseSetup.rentButton')
                          : t('databaseSetup.connectButton')}
                      </button>
                    ) : (
                      <form
                        className="space-y-3"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void submitConnect(capability);
                        }}
                      >
                        <label className="block text-xs font-semibold text-[#4A435C]">
                          {t('databaseSetup.labelField')}
                          <input
                            value={form.label}
                            onChange={(e) => setForm((current) => ({ ...current, label: e.target.value }))}
                            className="mt-1 w-full rounded-lg border border-[#211B2E]/15 px-3 py-2 text-sm"
                            maxLength={80}
                          />
                        </label>
                        {capability.requiresEndpoint && (
                          <label className="block text-xs font-semibold text-[#4A435C]">
                            {t('databaseSetup.endpointField')}
                            <input
                              value={form.endpointUrl}
                              onChange={(e) => setForm((current) => ({ ...current, endpointUrl: e.target.value }))}
                              placeholder={capability.provider === 'byo_supabase'
                                ? 'https://your-project.supabase.co'
                                : 'https://connector.example.com'}
                              className="mt-1 w-full rounded-lg border border-[#211B2E]/15 px-3 py-2 text-sm"
                            />
                          </label>
                        )}
                        {capability.allowedDatabases && (
                          <label className="block text-xs font-semibold text-[#4A435C]">
                            {t('databaseSetup.databaseField')}
                            <select
                              value={form.connectorDatabase}
                              onChange={(e) =>
                                setForm((current) => ({
                                  ...current,
                                  connectorDatabase: e.target.value as ConnectorDatabase,
                                }))
                              }
                              className="mt-1 w-full rounded-lg border border-[#211B2E]/15 px-3 py-2 text-sm bg-white"
                            >
                              {capability.allowedDatabases.map((database) => (
                                <option key={database} value={database}>{database}</option>
                              ))}
                            </select>
                          </label>
                        )}
                        {capability.requiresSecret && (
                          <label className="block text-xs font-semibold text-[#4A435C]">
                            {t('databaseSetup.secretField')}
                            <input
                              type="password"
                              autoComplete="off"
                              value={form.secret}
                              onChange={(e) => setForm((current) => ({ ...current, secret: e.target.value }))}
                              className="mt-1 w-full rounded-lg border border-[#211B2E]/15 px-3 py-2 text-sm"
                            />
                          </label>
                        )}
                        {capability.provider === 'byo_supabase' && (
                          <label className="block text-xs font-semibold text-[#4A435C]">
                            {t('databaseSetup.publishableKeyField')}
                            <input
                              value={form.publishableKey}
                              onChange={(e) =>
                                setForm((current) => ({ ...current, publishableKey: e.target.value }))
                              }
                              className="mt-1 w-full rounded-lg border border-[#211B2E]/15 px-3 py-2 text-sm"
                            />
                          </label>
                        )}
                        <p className="text-[11px] text-[#746D81] leading-relaxed">
                          {t('databaseSetup.secretNote')}
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="submit"
                            disabled={state.busy}
                            className="min-h-[40px] flex-1 rounded-lg bg-[#6C2CEB] text-white text-sm font-semibold disabled:opacity-50"
                          >
                            {state.busy ? t('databaseSetup.connecting') : t('databaseSetup.saveConnection')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setOpenProvider(null)}
                            className="min-h-[40px] px-3 rounded-lg border border-[#211B2E]/15 text-sm font-medium"
                          >
                            {t('databaseSetup.cancelBtn')}
                          </button>
                        </div>
                      </form>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </div>
      )}

      {state.connections.length > 0 && (
        <section className="rounded-2xl border border-[#211B2E]/10 bg-white p-5 sm:p-6 space-y-3">
          <h2 className="text-sm font-semibold">{t('databaseSetup.connectionHistory')}</h2>
          <div className="divide-y divide-[#211B2E]/10">
            {state.connections.map((connection) => (
              <div key={connection.connectionId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">{connection.label}</div>
                  <div className="text-xs text-[#574F6B] truncate">
                    {connection.provider} · {connection.status}
                    {connection.lastErrorCode ? ` · ${connection.lastErrorCode}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={state.busy}
                    onClick={() => void state.test(connection.connectionId)}
                    className="min-h-[34px] px-3 rounded-lg border border-[#211B2E]/15 text-xs font-semibold disabled:opacity-50"
                  >
                    {t('databaseSetup.testBtn')}
                  </button>
                  <button
                    type="button"
                    disabled={state.busy}
                    onClick={() => void state.disconnect(connection.connectionId)}
                    className="min-h-[34px] px-3 rounded-lg border border-red-200 text-xs font-semibold text-red-800 disabled:opacity-50"
                  >
                    {t('databaseSetup.removeBtn')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div role="status" className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950 space-y-1">
        <div className="font-semibold">{t('databaseSetup.migrationTitle')}</div>
        <p className="leading-relaxed">{t('databaseSetup.migrationDescription')}</p>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => onNavigate('/console')}
          className="min-h-[42px] px-4 rounded-lg border border-[#211B2E]/15 bg-white text-sm font-medium inline-flex items-center gap-2"
        >
          {t('databaseSetup.returnToConsole')}
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </>
  );
}
