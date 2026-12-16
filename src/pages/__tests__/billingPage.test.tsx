import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import i18n from '../../i18n';

vi.mock('../../features/billing/billingClient', () => ({
  getBillingProducts: vi.fn(async () => []),
  getBillingStatus: vi.fn(async () => ({
    status: 'inactive',
    recurrence: null,
    endsAt: null,
    remainingDays: 0,
    entitlements: [],
  })),
  submitLicenseKey: vi.fn(async () => ({
    status: 'active',
    recurrence: 'monthly',
    endsAt: null,
    remainingDays: 30,
  })),
}));

import { BillingPage, shouldShowExpiredNotice } from '../BillingPage';

function renderPage(): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <BillingPage onNavigate={vi.fn()} />
    </I18nextProvider>
  );
}

describe('BillingPage', () => {
  it('renders billing headings and the license form in English', async () => {
    await i18n.changeLanguage('en');
    const html = renderPage();
    expect(html).toContain('Builly Cloud');
    expect(html).toContain('Activate with a license key');
    expect(html).toContain('License Key');
  });

  it('renders billing headings and the license form in Thai', async () => {
    await i18n.changeLanguage('th');
    const html = renderPage();
    expect(html).toContain('เปิดใช้งานด้วย License Key');
    expect(html).toContain('แพ็กเกจปัจจุบัน');
    await i18n.changeLanguage('en');
  });
});

describe('shouldShowExpiredNotice', () => {
  const entitlement = { productCode: 'monthly', status: 'expired', startsAt: null, endsAt: null, remainingDays: 0 };

  it('shows the notice only when a previous entitlement ran out of days', () => {
    expect(shouldShowExpiredNotice(null)).toBe(false);
    expect(shouldShowExpiredNotice({ remainingDays: 0, entitlements: [] })).toBe(false);
    expect(shouldShowExpiredNotice({ remainingDays: 0, entitlements: [entitlement] })).toBe(true);
    expect(shouldShowExpiredNotice({ remainingDays: 5, entitlements: [entitlement] })).toBe(false);
  });
});
