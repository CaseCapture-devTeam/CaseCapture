import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ENGAGEMENT_SETTINGS, type AppConfigResponse, type ReferralTrigger } from '@casecapture/shared';
import i18n from '@/i18n';

vi.mock('./session', () => ({
  useSession: (sel: (s: unknown) => unknown) => sel({ register: async () => ({ ok: true }), notice: null, clearNotice: () => undefined }),
}));

import RegisterPage from './RegisterPage';
import { useAppConfig } from '@/features/appconfig/store';
import { clearStoredReferralCode } from '@/features/referral/refCode';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  clearStoredReferralCode();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  useAppConfig.setState({ config: null });
  clearStoredReferralCode();
});

function configWith(referrals: Record<string, unknown> | undefined): AppConfigResponse {
  return { support: { whatsapp: '', email: '', helpEn: '', helpAr: '' }, registrationOpen: true, engagement: referrals ? { ...DEFAULT_ENGAGEMENT_SETTINGS, referrals } : DEFAULT_ENGAGEMENT_SETTINGS } as unknown as AppConfigResponse;
}

async function show(search: string, referrals?: Record<string, unknown>) {
  useAppConfig.setState({ config: configWith(referrals) });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={[`/register${search}`]}><RegisterPage /></MemoryRouter>));
  return host.querySelector('[role="note"]')?.textContent ?? '';
}

const base = { enabled: true, inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10 };

describe('Register page: the invite banner follows the owner\'s trigger', () => {
  it.each([
    ['first_export', '1 extra free case after you export your first case.'],
    ['first_payment', '1 extra free case after your first payment.'],
    ['register', '1 extra free case when you sign up.'],
  ] as [ReferralTrigger, string][])('%s', async (trigger, tail) => {
    const text = await show('?ref=ACDEF34', { ...base, trigger });
    expect(text).toBe(`Invited by a colleague. You get ${tail}`);
  });

  it('config saved before the trigger existed reads as first export, and the size is the configured one (plural)', async () => {
    expect(await show('?ref=ACDEF34', { ...base, inviteeCredits: 3 })).toBe('Invited by a colleague. You get 3 extra free cases after you export your first case.');
  });

  it('shows no banner without a code, when invites are off, or when the new dentist gets nothing', async () => {
    expect(await show('', { ...base, trigger: 'register' })).toBe('');
    act(() => root?.unmount());
    host?.remove();
    clearStoredReferralCode();
    expect(await show('?ref=ACDEF34', { ...base, enabled: false, trigger: 'register' })).toBe('');
    act(() => root?.unmount());
    host?.remove();
    clearStoredReferralCode();
    expect(await show('?ref=ACDEF34', { ...base, inviteeCredits: 0, trigger: 'register' })).toBe('');
  });

  it('shows no banner with the shipped default (nothing extra for the new dentist), whatever the trigger, in English and Arabic', async () => {
    // The untouched shipped settings themselves (no override at all).
    expect(await show('?ref=ACDEF34')).toBe('');
    act(() => root?.unmount());
    host?.remove();
    for (const lang of ['en', 'ar']) {
      await i18n.changeLanguage(lang);
      for (const trigger of ['register', 'first_export', 'first_payment'] as ReferralTrigger[]) {
        clearStoredReferralCode();
        expect(await show('?ref=ACDEF34', { ...base, inviteeCredits: 0, trigger })).toBe('');
        act(() => root?.unmount());
        host?.remove();
      }
    }
  });

  it('reads in Arabic with the right plural, for every trigger', async () => {
    await i18n.changeLanguage('ar');
    expect(await show('?ref=ACDEF34', { ...base, inviteeCredits: 2, trigger: 'first_export' })).toBe('دعاك زميل. تحصل على حالتين مجانيتين إضافيتين بعد تصدير أول حالة لك.');
    act(() => root?.unmount());
    host?.remove();
    clearStoredReferralCode();
    expect(await show('?ref=ACDEF34', { ...base, inviteeCredits: 1, trigger: 'first_payment' })).toBe('دعاك زميل. تحصل على حالة مجانية إضافية واحدة بعد أول دفعة لك.');
    act(() => root?.unmount());
    host?.remove();
    clearStoredReferralCode();
    expect(await show('?ref=ACDEF34', { ...base, inviteeCredits: 5, trigger: 'register' })).toBe('دعاك زميل. تحصل على 5 حالات مجانية إضافية عند التسجيل.');
  });
});
