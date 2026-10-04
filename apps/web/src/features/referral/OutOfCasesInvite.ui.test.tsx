import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LicenceClaims, ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';

// The saved copy of the prices lives in the device database: these tests keep it empty.
vi.mock('@/storage/metaDb', () => ({ metaStore: { kvGet: async () => null, kvSet: async () => undefined } }));

import { useSession } from '@/features/auth/session';
import { ExportChargeLine } from '@/features/cases/editor/ExportCharge';
import { QuotaDialog } from '@/features/sync/QuotaDialog';
import { useQuotaDialog } from '@/features/sync/quotaDialogState';
import { useAddCases, useCheckout } from '@/features/billing/checkoutStore';
import { useBilling } from '@/features/billing/store';
import { useInviteDialog } from './inviteDialogStore';
import { useReferral } from './store';

/** Out of cases: inviting is shown as the free way NEXT TO paying (in the out-of-cases pop-up and in the blocked export card); paying works as before. */

const READY: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 0, invited: 0, joined: 0 };
const DAY = 24 * 60 * 60 * 1000;
const planLicence = (): LicenceClaims =>
  ({
    plan: { id: 'monthly', name: 'Monthly', billing: 'monthly' },
    quota: { monthlyLimit: 15, usedThisPeriod: 15, periodStart: Date.now() - 10 * DAY, periodEnd: Date.now() + 20 * DAY, bonusRemaining: 0, trialLimit: 3, trialUsed: 3, isTrial: false },
    wallet: { enabled: true, pricePerCase: 1000 },
    countRule: 'export',
    subscriptionEnd: Date.now() + 20 * DAY,
  }) as unknown as LicenceClaims;
const blocked = { kind: 'blocked', reason: 'limit_reached', cycle: 1, chargeReason: 'first', canTopUp: true } as const;

let root: Root | null = null;
let host: HTMLElement | null = null;
const referral = (data: Partial<ReferralDto> | null, state: 'ready' | 'loading' | 'error' = 'ready') =>
  useReferral.setState({ load: vi.fn(async () => undefined), data: data ? { ...READY, ...data } : null, state });

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ licence: planLicence(), online: true });
  useBilling.setState({ plans: null });
  useCheckout.setState({ target: null });
  useAddCases.setState({ open: false, goToPlans: null });
  useQuotaDialog.getState().hide();
  referral({});
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useQuotaDialog.getState().hide();
  useInviteDialog.getState().set(false);
  useReferral.getState().reset();
  vi.restoreAllMocks();
});

async function mount(ui: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter>{ui}</MemoryRouter>));
}
const settle = (ms = 60) => act(async () => new Promise((r) => setTimeout(r, ms)));
const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
const inviteBlock = () => document.querySelector<HTMLElement>('[data-testid="out-of-cases-invite"]');
const buttonIn = (el: ParentNode, label: string) => [...el.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === label) as HTMLButtonElement | undefined;
const showQuota = async (reason: 'limit_reached' | 'trial_exhausted' = 'limit_reached') => {
  await mount(<QuotaDialog />);
  await act(async () => useQuotaDialog.getState().show(reason));
  await settle();
};

describe('the out-of-cases pop-up', () => {
  it('shows the free way next to paying: a title, one truthful line with the owner\'s number, and an Invite button; paying is untouched', async () => {
    await showQuota();
    const dlg = dialogs()[0]!;
    const block = inviteBlock()!;
    expect(dlg.contains(block)).toBe(true);
    expect(block.textContent).toContain('Or get free cases');
    expect(document.querySelector('[data-testid="out-of-cases-invite-text"]')!.textContent).toBe('Invite a colleague. You get 2 free cases when they export their first case.');
    expect(buttonIn(block, 'Invite a colleague')).toBeDefined();
    // Paying works as always: Not now and Add cases are still in the footer, Add cases is still the one primary action.
    expect(buttonIn(dlg, 'Add cases')).toBeDefined();
    expect(buttonIn(dlg, 'Not now')).toBeDefined();
    expect(buttonIn(dlg, 'Add cases')!.className).toContain('bg-accent');
    await act(async () => buttonIn(dlg, 'Add cases')!.click());
    expect(useQuotaDialog.getState().reason).toBeNull();
    expect(useAddCases.getState().open).toBe(true);
  });

  it('follows the owner\'s trigger and number (register / first payment, one free case)', async () => {
    referral({ trigger: 'register', inviterCredits: 1 });
    await showQuota();
    expect(document.querySelector('[data-testid="out-of-cases-invite-text"]')!.textContent).toBe('Invite a colleague. You get 1 free case when they register.');
    await act(async () => root!.unmount());
    host!.remove();
    root = host = null;
    useQuotaDialog.getState().hide();
    referral({ trigger: 'first_payment', inviterCredits: 3 });
    await showQuota('trial_exhausted');
    expect(document.querySelector('[data-testid="out-of-cases-invite-text"]')!.textContent).toBe('Invite a colleague. You get 3 free cases when they make their first payment.');
  });

  it('Invite opens the invite pop-up OVER this one: the out-of-cases pop-up stays, so the dentist can still pay after', async () => {
    await showQuota();
    await act(async () => buttonIn(inviteBlock()!, 'Invite a colleague')!.click());
    await settle(200);
    expect(useQuotaDialog.getState().reason).toBe('limit_reached');
    expect(dialogs()).toHaveLength(2);
    expect(dialogs().some((d) => d.querySelector('h2')?.textContent === 'Invite a colleague, get 2 free cases')).toBe(true);
    expect(useInviteDialog.getState().open).toBe(true);
  });

  it('is not shown when invites are off, the data is not there, there is nothing in it for the inviter, or this month\'s limit is reached', async () => {
    for (const [data, state] of [[{ enabled: false }, 'ready'], [null, 'loading'], [null, 'error'], [{ inviterCredits: 0 }, 'ready'], [{ monthlyCap: 2, rewardedThisMonth: 2 }, 'ready']] as const) {
      referral(data, state);
      await showQuota();
      expect(dialogs()).toHaveLength(1);
      expect(inviteBlock(), JSON.stringify(data) + state).toBeNull();
      expect(buttonIn(dialogs()[0]!, 'Add cases')).toBeDefined();
      expect(dialogs()[0]!.textContent).not.toContain('free cases when');
      await act(async () => root!.unmount());
      host!.remove();
      root = host = null;
      useQuotaDialog.getState().hide();
    }
  });

  it('works in Arabic with the right plural', async () => {
    await i18n.changeLanguage('ar');
    referral({ inviterCredits: 2 });
    await showQuota();
    expect(document.querySelector('[data-testid="out-of-cases-invite-text"]')!.textContent).toBe('ادعُ زميلًا. تحصل على حالتين مجانيتين عندما يصدّر أول حالة له.');
    expect(inviteBlock()!.textContent).toContain('أو احصل على حالات مجانية');
    expect(buttonIn(inviteBlock()!, 'ادعُ زميلًا')).toBeDefined();
    await i18n.changeLanguage('en');
  });
});

describe('the blocked export card', () => {
  it('has the same free way under the Add cases button, which stays the primary action', async () => {
    await mount(<ExportChargeLine plan={blocked} />);
    const card = host!.querySelector<HTMLElement>('[role="alert"]')!;
    const add = buttonIn(card, 'Add cases')!;
    expect(add.className).toContain('bg-accent');
    const block = inviteBlock()!;
    expect(card.contains(block)).toBe(true);
    expect(add.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(block.textContent).toContain('You get 2 free cases when they export their first case.');
    await act(async () => buttonIn(block, 'Invite a colleague')!.click());
    await settle(200);
    expect(dialogs()).toHaveLength(1);
    expect(dialogs()[0]!.querySelector('h2')!.textContent).toBe('Invite a colleague, get 2 free cases');
  });

  it('is not there when invites are off, and not on the cards that are not about running out', async () => {
    referral({ enabled: false });
    await mount(<ExportChargeLine plan={blocked} />);
    expect(inviteBlock()).toBeNull();
    expect(buttonIn(host!, 'Add cases')).toBeDefined();
    await act(async () => root!.unmount());
    host!.remove();
    root = host = null;
    referral({});
    await mount(<ExportChargeLine plan={{ kind: 'charge', cycle: 1, reason: 'first', source: 'plan', price: 0, unlimited: false } as never} />);
    expect(inviteBlock()).toBeNull();
  });
});
