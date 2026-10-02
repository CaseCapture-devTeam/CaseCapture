import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { InviteCard } from './InviteCard';
import { useReferral } from './store';

const BASE: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 1, invited: 3, joined: 1 };
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ online: true });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  useReferral.getState().reset();
});

async function show(state: Partial<ReturnType<typeof useReferral.getState>>) {
  useReferral.setState({ load: vi.fn(async () => undefined), ...state });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<InviteCard />));
}

describe('InviteCard', () => {
  it('shows the reward, the link, the buttons and the counters', async () => {
    await show({ data: BASE, state: 'ready' });
    const text = host!.textContent ?? '';
    expect(text).toContain('Invite a colleague, get 2 free cases');
    expect(text).toContain('Your colleague gets 1 extra free case. Yours arrive when they export their first case.');
    expect(text).toContain('3 invited · 1 exported a first case');
    expect(text).not.toContain('reached this month');
    expect((host!.querySelector('input[readonly]') as HTMLInputElement).value).toMatch(/\/register\?ref=ACDEF34$/);
    const labels = [...host!.querySelectorAll('button, a')].map((el) => el.textContent?.trim());
    expect(labels).toEqual(expect.arrayContaining(['Copy', 'WhatsApp']));
    const wa = [...host!.querySelectorAll('a')].find((a) => a.textContent === 'WhatsApp') as HTMLAnchorElement;
    expect(wa.href.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(wa.href)).toContain('ACDEF34');
    // The shared message matches the new offer: the colleague gets an extra case after their first export.
    expect(decodeURIComponent(wa.href)).toContain('get 1 extra free case after you export your first case');
  });

  it('says so when no one was invited yet', async () => {
    await show({ data: { ...BASE, invited: 0, joined: 0, rewardedThisMonth: 0 }, state: 'ready' });
    expect(host!.textContent).toContain('No one invited yet');
  });

  it('uses the plural for the inviter reward (1 free case)', async () => {
    await show({ data: { ...BASE, inviterCredits: 1, inviteeCredits: 2 }, state: 'ready' });
    const text = host!.textContent ?? '';
    expect(text).toContain('Invite a colleague, get 1 free case');
    expect(text).not.toContain('get 1 free cases');
    expect(text).toContain('Your colleague gets 2 extra free cases.');
  });

  it('when the new dentist gets nothing, the text only talks about the inviter cases and the shared message has no offer', async () => {
    await show({ data: { ...BASE, inviteeCredits: 0 }, state: 'ready' });
    const text = host!.textContent ?? '';
    expect(text).toContain('Your free cases arrive when your colleague exports their first case.');
    expect(text).not.toContain('extra free case');
    const wa = [...host!.querySelectorAll('a')].find((a) => a.textContent === 'WhatsApp') as HTMLAnchorElement;
    expect(decodeURIComponent(wa.href)).not.toContain('extra free');
    expect(decodeURIComponent(wa.href)).toContain('ACDEF34');
  });

  it('shows a neutral note when the monthly limit of rewarded invites is reached, and not before', async () => {
    await show({ data: { ...BASE, monthlyCap: 3, rewardedThisMonth: 3 }, state: 'ready' });
    expect(host!.textContent).toContain('You reached this month’s limit of 3 rewarded invites. It starts again next month.');
    act(() => root?.unmount());
    host?.remove();
    await show({ data: { ...BASE, monthlyCap: 1, rewardedThisMonth: 1 }, state: 'ready' });
    expect(host!.textContent).toContain('limit of 1 rewarded invite. It starts');
    act(() => root?.unmount());
    host?.remove();
    await show({ data: { ...BASE, monthlyCap: 3, rewardedThisMonth: 2 }, state: 'ready' });
    expect(host!.textContent).not.toContain('reached this month');
    act(() => root?.unmount());
    host?.remove();
    // 0 = no limit, so never reached.
    await show({ data: { ...BASE, monthlyCap: 0, rewardedThisMonth: 50 }, state: 'ready' });
    expect(host!.textContent).not.toContain('reached this month');
  });

  it('is hidden when the owner switched invites off', async () => {
    await show({ data: { ...BASE, enabled: false, code: null, link: null }, state: 'ready' });
    expect(host!.textContent).toBe('');
  });

  it('says so when it cannot load, and offers a retry', async () => {
    await show({ data: null, state: 'error' });
    expect(host!.textContent).toContain('We could not load your invite link.');
    expect([...host!.querySelectorAll('button')].some((b) => b.textContent === 'Try again')).toBe(true);
  });

  it('works in Arabic with the reward in the right plural', async () => {
    await i18n.changeLanguage('ar');
    await show({ data: { ...BASE, inviteeCredits: 2, inviterCredits: 1, monthlyCap: 2, rewardedThisMonth: 2, joined: 2 }, state: 'ready' });
    const text = host!.textContent ?? '';
    expect(text).toContain('ادعُ زميلًا واحصل على حالة مجانية واحدة');
    expect(text).toContain('يحصل زميلك على حالتين مجانيتين إضافيتين');
    expect(text).toContain('تمت دعوة 3 · صدّر أول حالة: 2');
    expect(text).toContain('وصلت إلى حد هذا الشهر: دعوتان بمكافأة');
    await i18n.changeLanguage('en');
  });
});

describe('InviteCard follows the owner\'s trigger', () => {
  const TRIGGERS = ['register', 'first_export', 'first_payment'] as const;
  const EN = {
    register: { when: 'they register', after: 'when you sign up', colleague: 'your colleague registers', stats: '3 invited · 1 joined' },
    first_export: { when: 'they export their first case', after: 'after you export your first case', colleague: 'your colleague exports their first case', stats: '3 invited · 1 exported a first case' },
    first_payment: { when: 'they make their first payment', after: 'after your first payment', colleague: 'your colleague makes their first payment', stats: '3 invited · 1 made a first payment' },
  } as const;

  it.each(TRIGGERS)('English, %s: body, share message and counter', async (trigger) => {
    await show({ data: { ...BASE, trigger }, state: 'ready' });
    const text = host!.textContent ?? '';
    expect(text).toContain(`Your colleague gets 1 extra free case. Yours arrive when ${EN[trigger].when}.`);
    expect(text).toContain(EN[trigger].stats);
    const wa = [...host!.querySelectorAll('a')].find((a) => a.textContent === 'WhatsApp') as HTMLAnchorElement;
    expect(decodeURIComponent(wa.href)).toContain(`get 1 extra free case ${EN[trigger].after}: `);
  });

  it.each(TRIGGERS)('English, %s, nothing for the new dentist: the inviter-only sentence', async (trigger) => {
    await show({ data: { ...BASE, trigger, inviteeCredits: 0 }, state: 'ready' });
    expect(host!.textContent).toContain(`Your free cases arrive when ${EN[trigger].colleague}.`);
  });

  it('Arabic, every trigger, with the plural of the colleague gift', async () => {
    await i18n.changeLanguage('ar');
    const cases: [(typeof TRIGGERS)[number], number, string, string][] = [
      ['register', 1, 'يحصل زميلك على حالة مجانية إضافية واحدة. وتصلك حالاتك عندما يسجّل.', 'عند التسجيل'],
      ['first_export', 2, 'يحصل زميلك على حالتين مجانيتين إضافيتين. وتصلك حالاتك عندما يصدّر أول حالة له.', 'بعد تصدير أول حالة لك'],
      ['first_payment', 5, 'يحصل زميلك على 5 حالات مجانية إضافية. وتصلك حالاتك عندما يدفع أول دفعة.', 'بعد أول دفعة لك'],
    ];
    for (const [trigger, count, body, after] of cases) {
      await show({ data: { ...BASE, trigger, inviteeCredits: count }, state: 'ready' });
      expect(host!.textContent).toContain(body);
      const wa = [...host!.querySelectorAll('a')].find((a) => a.textContent === 'واتساب') as HTMLAnchorElement;
      expect(decodeURIComponent(wa.href)).toContain(`${after}: `);
      act(() => root?.unmount());
      host?.remove();
      useReferral.getState().reset();
    }
    await i18n.changeLanguage('en');
  });
});
