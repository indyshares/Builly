import React, { useEffect, useState } from 'react';
import { ArrowLeft, Download, KeyRound, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { useAuth } from '../features/identity/AuthContext';
import {
  BackupCodeStatus,
  getBackupCodeStatus,
  rotateBackupCodes,
} from '../features/identity/backupCodeClient';

interface Props {
  onNavigate: (to: string, options?: { replace?: boolean }) => void;
}

export const AccountSecurityPage: React.FC<Props> = ({ onNavigate }) => {
  const { owner, refreshBackupCodeStatus } = useAuth();
  const [status, setStatus] = useState<BackupCodeStatus | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [filename, setFilename] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refresh = async () => {
    try {
      const next = await getBackupCodeStatus();
      setStatus(next);
      await refreshBackupCodeStatus();
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load recovery-code status.');
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const issueCodes = async () => {
    if ((status?.remaining || 0) > 0 &&
        !window.confirm('Creating a new set immediately revokes all remaining codes. Continue?')) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await rotateBackupCodes();
      setCodes(result.codes);
      setFilename(result.filename);
      setStatus({ remaining: result.count, total: 10 });
      await refreshBackupCodeStatus();
      setMessage('New recovery codes are ready. Download and store them somewhere safe; they are shown only once.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create recovery codes.');
    } finally {
      setBusy(false);
    }
  };

  const downloadCodes = () => {
    if (!codes) return;
    const text = [
      'Builly account recovery codes',
      `Account user ID: ${owner?.ownerId || 'unknown'}`,
      'Each code works once. Store this file securely and do not share it.',
      '',
      ...codes,
      '',
    ].join('\r\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename || `builly-backup-code-${owner?.ownerId || 'account'}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="min-h-screen bg-[#F7F6FA] text-[#211B2E]">
      <header className="h-16 px-4 sm:px-8 bg-white border-b border-[#211B2E]/10 flex items-center">
        <button type="button" onClick={() => onNavigate('/console')} className="inline-flex items-center gap-2 text-sm font-medium">
          <ArrowLeft className="w-4 h-4" /> Back to Organization Console
        </button>
      </header>
      <section className="max-w-3xl mx-auto p-5 sm:p-8 space-y-6">
        <div>
          <div className="inline-flex items-center gap-2 text-sm text-[#6C2CEB] font-semibold">
            <ShieldCheck className="w-4 h-4" /> Account security
          </div>
          <h1 className="mt-2 text-2xl font-semibold">Password recovery codes</h1>
          <p className="mt-2 text-sm text-[#574F6B]">
            Use a one-time code to set a new password if you cannot access your account. Builly never emails password-reset links.
          </p>
        </div>
        <div className="rounded-2xl bg-white border border-[#211B2E]/10 p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3">
            <KeyRound className="w-5 h-5 text-[#6C2CEB] mt-0.5" />
            <div>
              <h2 className="font-semibold">Recovery codes</h2>
              <p className="mt-1 text-sm text-[#574F6B]">
                {status ? `${status.remaining} of ${status.total} unused codes remain.` : 'Checking recovery-code status…'}
              </p>
            </div>
          </div>
          {status?.remaining === 0 && (
            <div role="alert" className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-950">
              No unused recovery codes remain. Create a new set now to keep password recovery available.
            </div>
          )}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {message && <p role="status" className="text-sm text-green-800">{message}</p>}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={busy || !status}
              onClick={() => void issueCodes()}
              className="min-h-10 px-4 rounded-lg bg-[#6C2CEB] text-white text-sm font-semibold disabled:opacity-50 inline-flex items-center gap-2"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              {status?.remaining ? 'Replace recovery codes' : 'Create 10 recovery codes'}
            </button>
            {codes && (
              <button
                type="button"
                onClick={downloadCodes}
                className="min-h-10 px-4 rounded-lg border border-[#211B2E]/20 text-sm font-semibold inline-flex items-center gap-2"
              >
                <Download className="w-4 h-4" /> Download {filename}
              </button>
            )}
          </div>
          {codes && (
            <div className="rounded-xl bg-[#211B2E] text-white p-4">
              <p className="text-xs text-white/70 mb-3">These codes are visible only until you leave this page.</p>
              <ol className="grid sm:grid-cols-2 gap-2 font-mono text-sm">
                {codes.map((code) => <li key={code}>{code}</li>)}
              </ol>
            </div>
          )}
        </div>
        <div className="text-xs text-[#574F6B] break-all">
          Signed in as {owner?.email || owner?.ownerId}
        </div>
        <button
          type="button"
          onClick={() => onNavigate('/account/billing')}
          className="inline-flex items-center gap-2 text-sm font-medium text-[#6C2CEB] hover:underline"
        >
          <KeyRound className="w-4 h-4" /> Builly Cloud billing &amp; license key
        </button>
      </section>
    </main>
  );
};
