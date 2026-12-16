import React, { useEffect, useState } from 'react';
import { ArrowLeft, CreditCard, KeyRound, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  BillingProduct,
  BillingStatusView,
  getBillingProducts,
  getBillingStatus,
  submitLicenseKey,
} from '../features/billing/billingClient';

interface Props {
  onNavigate: (to: string, options?: { replace?: boolean }) => void;
}

/** Show the expired-subscription notice only when a previous entitlement ran out (0 days left). */
export function shouldShowExpiredNotice(
  status: Pick<BillingStatusView, 'remainingDays' | 'entitlements'> | null
): boolean {
  return Boolean(status && status.remainingDays === 0 && status.entitlements.length > 0);
}

function fallbackProducts(): BillingProduct[] {
  const monthlyUrl = (import.meta.env.VITE_GUMROAD_MONTHLY_URL as string | undefined) || '';
  const yearlyUrl = (import.meta.env.VITE_GUMROAD_YEARLY_URL as string | undefined) || '';
  if (!monthlyUrl || !yearlyUrl) return [];
  return [
    {
      productCode: 'monthly',
      productId: '',
      recurrence: 'monthly',
      checkoutUrl: monthlyUrl,
      label: '',
      priceCents: 5900,
      currency: 'THB',
    },
    {
      productCode: 'yearly',
      productId: '',
      recurrence: 'yearly',
      checkoutUrl: yearlyUrl,
      label: '',
      priceCents: 64900,
      currency: 'THB',
    },
  ];
}

export const BillingPage: React.FC<Props> = ({ onNavigate }) => {
  const { t, i18n } = useTranslation();
  const [products, setProducts] = useState<BillingProduct[] | null>(null);
  const [status, setStatus] = useState<BillingStatusView | null>(null);
  const [licenseKey, setLicenseKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refreshStatus = async () => {
    try {
      setStatus(await getBillingStatus());
    } catch {
      // Status is best-effort; the purchase/license flows surface their own errors.
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const next = await getBillingProducts();
        if (!cancelled) setProducts(next.length > 0 ? next : fallbackProducts());
      } catch {
        if (!cancelled) setProducts(fallbackProducts());
      }
      await refreshStatus();
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const buyNow = (checkoutUrl: string) => {
    if (checkoutUrl) window.location.assign(checkoutUrl);
  };

  const activate = async (event: React.FormEvent) => {
    event.preventDefault();
    const key = licenseKey.trim();
    if (key.length < 8) {
      setError(t('billing.licenseTooShort'));
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await submitLicenseKey(key);
      setLicenseKey('');
      setMessage(t('billing.activatedMsg'));
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('billing.activationFailed'));
    } finally {
      setBusy(false);
    }
  };

  const expiredNotice = shouldShowExpiredNotice(status);
  const formatDate = (value: string | null) =>
    value ? new Date(value).toLocaleDateString(i18n.language || 'en') : null;

  const planName = (code: string) =>
    code === 'yearly' ? t('billing.yearlyName') : t('billing.monthlyName');

  return (
    <main className="min-h-screen bg-[#F7F6FA] text-[#211B2E]">
      <header className="h-16 px-4 sm:px-8 bg-white border-b border-[#211B2E]/10 flex items-center">
        <button
          type="button"
          onClick={() => onNavigate('/console')}
          className="inline-flex items-center gap-2 text-sm font-medium"
        >
          <ArrowLeft className="w-4 h-4" /> {t('billing.back')}
        </button>
      </header>
      <section className="max-w-3xl mx-auto p-5 sm:p-8 space-y-6">
        <div>
          <div className="inline-flex items-center gap-2 text-sm text-[#6C2CEB] font-semibold">
            <CreditCard className="w-4 h-4" /> {t('billing.eyebrow')}
          </div>
          <h1 className="mt-2 text-2xl font-semibold">{t('billing.title')}</h1>
          <p className="mt-2 text-sm text-[#574F6B]">{t('billing.subtitle')}</p>
        </div>

        {expiredNotice && (
          <div role="alert" className="rounded-xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-950">
            <p className="font-semibold">{t('billing.expiredTitle')}</p>
            <p className="mt-1">{t('billing.expiredNotice')}</p>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="text-sm text-green-800">
            {message}
          </p>
        )}

        <div className="rounded-2xl bg-white border border-[#211B2E]/10 p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="font-semibold">{t('billing.currentPlan')}</h2>
            {loading ? (
              <p className="mt-1 text-sm text-[#574F6B] inline-flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> {t('billing.loading')}
              </p>
            ) : status && status.entitlements.length > 0 ? (
              <div className="mt-1 text-sm text-[#574F6B] space-y-1">
                <p>
                  {planName(status.recurrence || '')} —{' '}
                  {status.status === 'active' ? t('billing.statusActive') : status.status}
                </p>
                <p>{t('billing.remainingDays', { count: status.remainingDays })}</p>
                {formatDate(status.endsAt) && (
                  <p>{t('billing.endsAt', { date: formatDate(status.endsAt) })}</p>
                )}
              </div>
            ) : (
              <p className="mt-1 text-sm text-[#574F6B]">{t('billing.noSubscription')}</p>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {(products || []).map((product) => (
              <div key={product.productCode} className="rounded-xl border border-[#211B2E]/10 p-4 space-y-3">
                <div>
                  <p className="font-semibold">{planName(product.productCode)}</p>
                  <p className="text-sm text-[#574F6B]">
                    ฿{(product.priceCents / 100).toLocaleString(i18n.language || 'en')}
                    {product.productCode === 'yearly' ? t('billing.perYear') : t('billing.perMonth')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => buyNow(product.checkoutUrl)}
                  className="w-full min-h-10 rounded-lg bg-[#6C2CEB] text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
                >
                  <CreditCard className="w-4 h-4" />
                  {product.productCode === 'yearly' ? t('billing.buyYearly') : t('billing.buyMonthly')}
                </button>
              </div>
            ))}
          </div>
          {!loading && products !== null && products.length === 0 && (
            <p role="alert" className="text-sm text-amber-800">
              {t('billing.configMissing')}
            </p>
          )}
          <p className="text-xs text-[#574F6B]">{t('billing.manageOnGumroad')}</p>
        </div>

        <form
          onSubmit={(event) => void activate(event)}
          className="rounded-2xl bg-white border border-[#211B2E]/10 p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-start gap-3">
            <KeyRound className="w-5 h-5 text-[#6C2CEB] mt-0.5" />
            <div>
              <h2 className="font-semibold">{t('billing.licenseTitle')}</h2>
              <p className="mt-1 text-sm text-[#574F6B]">{t('billing.licenseDesc')}</p>
            </div>
          </div>
          <label className="block text-sm font-medium" htmlFor="builly-license-key">
            {t('billing.licenseLabel')}
          </label>
          <input
            id="builly-license-key"
            value={licenseKey}
            onChange={(event) => setLicenseKey(event.target.value)}
            placeholder={t('billing.licensePlaceholder')}
            autoComplete="off"
            className="w-full min-h-11 rounded-lg border border-[#211B2E]/20 px-3 text-sm font-mono"
          />
          <button
            type="submit"
            disabled={busy}
            className="min-h-10 px-4 rounded-lg bg-[#211B2E] text-white text-sm font-semibold disabled:opacity-50 inline-flex items-center gap-2"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
            {busy ? t('billing.activatingBtn') : t('billing.activateBtn')}
          </button>
        </form>
      </section>
    </main>
  );
};
