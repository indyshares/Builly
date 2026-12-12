import React, { useState } from 'react';
import { ArrowLeft, Loader2, ShieldCheck } from 'lucide-react';
import { resetPasswordWithBackupCode } from '../features/identity/backupCodeClient';

interface Props {
  onNavigate: (to: string, options?: { replace?: boolean }) => void;
}

export const BackupCodeRecoveryPage: React.FC<Props> = ({ onNavigate }) => {
  const [backupCode, setBackupCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (password.length < 12) {
      setError('Use a password with at least 12 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await resetPasswordWithBackupCode(backupCode, password);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset the password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#F7F6FA] flex items-center justify-center p-4 text-[#211B2E]">
      <section className="w-full max-w-md rounded-2xl bg-white border border-[#211B2E]/10 p-6 sm:p-8 space-y-5">
        <button type="button" onClick={() => onNavigate('/login')} className="inline-flex items-center gap-2 text-sm text-[#574F6B]">
          <ArrowLeft className="w-4 h-4" /> Back to sign in
        </button>
        <div>
          <ShieldCheck className="w-7 h-7 text-[#6C2CEB]" />
          <h1 className="mt-3 text-2xl font-semibold">Reset with a backup code</h1>
          <p className="mt-2 text-sm text-[#574F6B]">Each backup code can be used once. No reset email will be sent.</p>
        </div>
        {done ? (
          <div className="space-y-4">
            <p role="status" className="text-sm text-green-800">Password changed. Sign in with your email and new password.</p>
            <button type="button" onClick={() => onNavigate('/login', { replace: true })} className="w-full min-h-11 rounded-lg bg-[#6C2CEB] text-white font-semibold">
              Go to sign in
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <label className="block text-sm font-medium">
              Backup code
              <input value={backupCode} onChange={(event) => setBackupCode(event.target.value)} autoComplete="one-time-code" required className="mt-1 w-full rounded-lg border border-[#211B2E]/20 px-3 py-2.5 font-mono" />
            </label>
            <label className="block text-sm font-medium">
              New password
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" minLength={12} maxLength={128} required className="mt-1 w-full rounded-lg border border-[#211B2E]/20 px-3 py-2.5" />
            </label>
            <label className="block text-sm font-medium">
              Confirm new password
              <input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" minLength={12} maxLength={128} required className="mt-1 w-full rounded-lg border border-[#211B2E]/20 px-3 py-2.5" />
            </label>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <button disabled={busy} className="w-full min-h-11 rounded-lg bg-[#6C2CEB] text-white font-semibold disabled:opacity-50 inline-flex justify-center items-center gap-2">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />} Reset password
            </button>
          </form>
        )}
      </section>
    </main>
  );
};
