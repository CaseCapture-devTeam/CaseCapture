import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReferralDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useSession } from '@/features/auth/session';
import { InviteChip } from './InviteChip';
import { InviteDialogHost } from './InviteDialogHost';
import { openInviteDialog, useInviteDialog } from './inviteDialogStore';
import { referralApi, useReferral } from './store';

const BASE: ReferralDto = { enabled: true, code: 'ACDEF34', link: 'http://x/register?ref=ACDEF34', inviterCredits: 2, inviteeCredits: 1, monthlyCap: 10, trigger: 'first_export', rewardedThisMonth: 1, invited: 3, joined: 1 };
const realLoad = useReferral.getState().load;
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  useSession.setState({ online: true });
  useReferral.setState({ load: realLoad });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  useReferral.getState().reset();
  vi.restoreAllMocks();
});

async function mount(ui: ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(ui));
}
/** Put the data in the store (load is a no-op) and show one chip. */
async function show(state: Partial<ReturnType<typeof useReferral.getState>>, ui: ReactNode = <InviteChip />) {
  useReferral.setState({ load: vi.fn(async () => undefined), ...state });
  await mount(ui);
}
const chip = () => host!.querySelector<HTMLButtonElement>('[data-invite-chip]');
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
async function openDialog() {
  await act(async () => chip()!.click());
  expect(dialog()).not.toBeNull();
  return dialog()!;
}

describe('InviteChip label', () => {
  it('says what the dentist gets, in the right plural', async () => {
    await show({ data: BASE, state: 'ready' });
    expect(chip()!.textContent).toBe('Invite & get 2 free credits');
    act(() => root?.unmount());
    host?.remove();
    await show({ data: { ...BASE, inviterCredits: 1 }, state: 'ready' });
    expect(chip()!.textContent).toBe('Invite & get 1 free credit');
  });

  it('has a shorter wording when compact, and keeps the full sentence as its name', async () => {
    await show({ data: BASE, state: 'ready' }, <InviteChip compact />);
    expect(chip()!.textContent).toBe('Get 2 free credits');
    expect(chip()!.getAttribute('aria-label')).toBe('Invite a colleague, get 2 free credits');
    // The full chip needs no extra name: its own text is the name.
    act(() => root?.unmount());
    host?.remove();
    await show({ data: BASE, state: 'ready' });
    expect(chip()!.hasAttribute('aria-label')).toBe(false);
    expect(chip()!.getAttribute('aria-haspopup')).toBe('dialog');
  });

  it('never says "0 free cases": with nothing in it for the inviter it is just "Invite a colleague"', async () => {
    await show({ data: { ...BASE, inviterCredits: 0 }, state: 'ready' });
    expect(chip()!.textContent).toBe('Invite a colleague');
    expect(host!.textContent).not.toContain('0 free');
  });

  it('Arabic: every plural form reads naturally', async () => {
    await i18n.changeLanguage('ar');
    const full: [number, string][] = [
      [0, 'ادع زميلا واحصل على 0 رصيد مجاني'],
      [1, 'ادع زميلا واحصل على رصيد مجاني واحد'],
      [2, 'ادع زميلا واحصل على 2 رصيد مجاني'],
      [3, 'ادع زميلا واحصل على 3 رصيد مجاني'],
      [11, 'ادع زميلا واحصل على 11 رصيد مجاني'],
      [100, 'ادع زميلا واحصل على 100 رصيد مجاني'],
    ];
    for (const [count, text] of full) expect(i18n.t('invite.chip', { count })).toBe(text);
    const short: [number, string][] = [
      [0, 'احصل على 0 رصيد مجاني'],
      [1, 'احصل على رصيد مجاني واحد'],
      [2, 'احصل على 2 رصيد مجاني'],
      [3, 'احصل على 3 رصيد مجاني'],
      [11, 'احصل على 11 رصيد مجاني'],
      [100, 'احصل على 100 رصيد مجاني'],
    ];
    for (const [count, text] of short) expect(i18n.t('invite.chipShort', { count })).toBe(text);

    await show({ data: { ...BASE, inviterCredits: 2 }, state: 'ready' });
    expect(chip()!.textContent).toBe('ادع زميلا واحصل على 2 رصيد مجاني');
    act(() => root?.unmount());
    host?.remove();
    await show({ data: { ...BASE, inviterCredits: 2 }, state: 'ready' }, <InviteChip compact />);
    expect(chip()!.textContent).toBe('احصل على 2 رصيد مجاني');
    expect(chip()!.getAttribute('aria-label')).toBe('ادع زميلا واحصل على 2 رصيد مجاني');
  });
});

describe('InviteChip visibility', () => {
  it('shows nothing when the owner switched invites off or the account has no code', async () => {
    await show({ data: { ...BASE, enabled: false, code: null, link: null }, state: 'ready' });
    expect(host!.textContent).toBe('');
    expect(chip()).toBeNull();
    act(() => root?.unmount());
    host?.remove();
    await show({ data: { ...BASE, code: null, link: null }, state: 'ready' });
    expect(chip()).toBeNull();
  });

  it('shows nothing while loading for the first time, and when loading failed or there is no connection', async () => {
    for (const state of ['idle', 'loading', 'error', 'offline'] as const) {
      await show({ data: null, state });
      expect(chip(), state).toBeNull();
      expect(host!.textContent, state).toBe('');
      act(() => root?.unmount());
      host?.remove();
    }
  });
});

describe('InviteChip opens the invite pop-up', () => {
  it('shows the headline, the reward line, the link, the buttons and the counter', async () => {
    await show({ data: BASE, state: 'ready' });
    expect(dialog()).toBeNull();
    const d = await openDialog();
    const text = d.textContent ?? '';
    expect(d.querySelector('h2')!.textContent).toBe('Invite a colleague, get 2 free credits');
    expect(text).toContain('Your colleague gets 1 extra free credit. Yours arrive when they export their first case.');
    expect(text).toContain('3 invited · 1 exported a first case');
    expect(text).not.toContain('reached this month');
    expect((d.querySelector('input[readonly]') as HTMLInputElement).value).toMatch(/\/register\?ref=ACDEF34$/);
    const labels = [...d.querySelectorAll('button, a')].map((el) => el.textContent?.trim());
    expect(labels).toEqual(expect.arrayContaining(['Copy', 'WhatsApp']));
    const wa = [...d.querySelectorAll('a')].find((a) => a.textContent === 'WhatsApp') as HTMLAnchorElement;
    expect(wa.href.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(wa.href)).toContain('ACDEF34');
    // The shared message matches the offer: the colleague gets an extra case after their first export.
    expect(decodeURIComponent(wa.href)).toContain('get 1 extra free credit after you export your first case');
  });

  it('refreshes the numbers when it opens', async () => {
    await show({ data: BASE, state: 'ready' });
    const load = useReferral.getState().load as unknown as ReturnType<typeof vi.fn>;
    load.mockClear();
    await openDialog();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('closes with the Close button and gives the focus back to the chip', async () => {
    vi.useFakeTimers();
    try {
      await show({ data: BASE, state: 'ready' });
      chip()!.focus();
      await openDialog();
      await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')!.click());
      await act(async () => {
        await vi.runAllTimersAsync();
      });
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(chip());
    } finally {
      vi.useRealTimers();
    }
  });

  it('says so when no one was invited yet', async () => {
    await show({ data: { ...BASE, invited: 0, joined: 0, rewardedThisMonth: 0 }, state: 'ready' });
    expect((await openDialog()).textContent).toContain('No one invited yet');
  });

  it('uses the plural for the inviter reward (1 free case)', async () => {
    await show({ data: { ...BASE, inviterCredits: 1, inviteeCredits: 2 }, state: 'ready' });
    const text = (await openDialog()).textContent ?? '';
    expect(text).toContain('Invite a colleague, get 1 free credit');
    expect(text).not.toContain('get 1 free cases');
    expect(text).toContain('Your colleague gets 2 extra free credits.');
  });

  it('when the new dentist gets nothing, the text only talks about the inviter cases and the shared message has no offer', async () => {
    await show({ data: { ...BASE, inviteeCredits: 0 }, state: 'ready' });
    const d = await openDialog();
    const text = d.textContent ?? '';
    expect(text).toContain('Your free credits arrive when your colleague exports their first case.');
    expect(text).not.toContain('extra free case');
    const wa = [...d.querySelectorAll('a')].find((a) => a.textContent === 'WhatsApp') as HTMLAnchorElement;
    expect(decodeURIComponent(wa.href)).not.toContain('extra free');
    expect(decodeURIComponent(wa.href)).toContain('ACDEF34');
  });

  it('shows a neutral note when the monthly limit of rewarded colleagues (invites and shared cases) is reached, and not before', async () => {
    const note = async (over: Partial<ReferralDto>) => {
      await show({ data: { ...BASE, ...over }, state: 'ready' });
      const text = (await openDialog()).textContent ?? '';
      act(() => root?.unmount());
      host?.remove();
      return text;
    };
    expect(await note({ monthlyCap: 3, rewardedThisMonth: 3 })).toContain('You reached this month’s limit of 3 rewarded colleagues (invites and shared cases). It starts again next month.');
    expect(await note({ monthlyCap: 1, rewardedThisMonth: 1 })).toContain('limit of 1 rewarded colleague (invite or shared case). It starts');
    expect(await note({ monthlyCap: 3, rewardedThisMonth: 2 })).not.toContain('reached this month');
    // 0 = no limit, so never reached.
    expect(await note({ monthlyCap: 0, rewardedThisMonth: 50 })).not.toContain('reached this month');
  });

  it('works in Arabic with the reward in the right plural', async () => {
    await i18n.changeLanguage('ar');
    await show({ data: { ...BASE, inviteeCredits: 2, inviterCredits: 1, monthlyCap: 2, rewardedThisMonth: 2, joined: 2 }, state: 'ready' });
    const text = (await openDialog()).textContent ?? '';
    expect(text).toContain('ادع زميلا واحصل على رصيد مجاني واحد');
    expect(text).toContain('يحصل زميلك على 2 رصيد مجاني إضافي');
    expect(text).toContain('تمت دعوة 3 · صدر أول حالة: 2');
    expect(text).toContain('وصلت إلى حد هذا الشهر: زميلان بمكافأة');
  });
});

describe('one invite pop-up for every entry point (the chip and the Home smart line)', () => {
  it('openInviteDialog() opens the very pop-up the chip opens: one dialog, with the chip\'s numbers, and fresh numbers are asked for', async () => {
    await show({ data: BASE, state: 'ready' });
    const load = useReferral.getState().load as unknown as ReturnType<typeof vi.fn>;
    load.mockClear();
    expect(dialog()).toBeNull();
    await act(async () => openInviteDialog());
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(dialog()!.querySelector('h2')!.textContent).toBe('Invite a colleague, get 2 free credits');
    expect(load).toHaveBeenCalledTimes(1);
    const viaStore = dialog()!.textContent;
    // Same dialog as a tap on the chip: on a fresh page, opened from the chip, the content is identical.
    act(() => root?.unmount());
    host?.remove();
    root = host = null;
    await show({ data: BASE, state: 'ready' });
    expect((await openDialog()).textContent).toBe(viaStore);
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  });

  it('opening it again while it is open does not stack a second pop-up', async () => {
    await show({ data: BASE, state: 'ready' });
    await act(async () => openInviteDialog());
    await act(async () => openInviteDialog());
    await act(async () => chip()!.click());
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  });

  it('the chip draws it: when the chip goes away (another page) the pop-up closes and the state is reset', async () => {
    await show({ data: BASE, state: 'ready' });
    await act(async () => openInviteDialog());
    expect(useInviteDialog.getState().open).toBe(true);
    act(() => root?.unmount());
    host?.remove();
    root = host = null;
    expect(useInviteDialog.getState().open).toBe(false);
    expect(dialog()).toBeNull();
  });

  it('closing it from the dialog closes the shared state, so the next open works again', async () => {
    vi.useFakeTimers();
    try {
      await show({ data: BASE, state: 'ready' });
      await act(async () => openInviteDialog());
      await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')!.click());
      await act(async () => {
        await vi.runAllTimersAsync();
      });
      expect(useInviteDialog.getState().open).toBe(false);
      await act(async () => openInviteDialog());
      expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('without a chip on the page (invites off for this dentist) nothing draws a pop-up, and nothing is left open for later', async () => {
    await show({ data: { ...BASE, enabled: false, code: null, link: null }, state: 'ready' });
    await act(async () => openInviteDialog());
    expect(dialog()).toBeNull();
    useInviteDialog.getState().set(false);
  });
});

const TRIGGERS_ALL = ['register', 'first_export', 'first_payment'] as const;

describe('InviteChip follows the owner\'s trigger', () => {
  const TRIGGERS = ['register', 'first_export', 'first_payment'] as const;
  const EN = {
    register: { when: 'they register', after: 'when you sign up', colleague: 'your colleague registers', stats: '3 invited · 1 joined' },
    first_export: { when: 'they export their first case', after: 'after you export your first case', colleague: 'your colleague exports their first case', stats: '3 invited · 1 exported a first case' },
    first_payment: { when: 'they make their first payment', after: 'after your first payment', colleague: 'your colleague makes their first payment', stats: '3 invited · 1 made a first payment' },
  } as const;

  it.each(TRIGGERS)('English, %s: body, share message and counter', async (trigger) => {
    await show({ data: { ...BASE, trigger }, state: 'ready' });
    const d = await openDialog();
    const text = d.textContent ?? '';
    expect(text).toContain(`Your colleague gets 1 extra free credit. Yours arrive when ${EN[trigger].when}.`);
    expect(text).toContain(EN[trigger].stats);
    const wa = [...d.querySelectorAll('a')].find((a) => a.textContent === 'WhatsApp') as HTMLAnchorElement;
    expect(decodeURIComponent(wa.href)).toContain(`get 1 extra free credit ${EN[trigger].after}: `);
  });

  it.each(TRIGGERS)('English, %s, nothing for the new dentist: the inviter-only sentence', async (trigger) => {
    await show({ data: { ...BASE, trigger, inviteeCredits: 0 }, state: 'ready' });
    expect((await openDialog()).textContent).toContain(`Your free credits arrive when ${EN[trigger].colleague}.`);
  });

  it('Arabic, every trigger, with the plural of the colleague gift', async () => {
    await i18n.changeLanguage('ar');
    const cases: [(typeof TRIGGERS)[number], number, string, string][] = [
      ['register', 1, 'يحصل زميلك على رصيد مجاني إضافي واحد. ويصلك رصيدك عندما يسجل.', 'عند التسجيل'],
      ['first_export', 2, 'يحصل زميلك على 2 رصيد مجاني إضافي. ويصلك رصيدك عندما يصدر أول حالة له.', 'بعد تصدير أول حالة لك'],
      ['first_payment', 5, 'يحصل زميلك على 5 رصيد مجاني إضافي. ويصلك رصيدك عندما يدفع أول دفعة.', 'بعد أول دفعة لك'],
    ];
    for (const [trigger, count, body, after] of cases) {
      await show({ data: { ...BASE, trigger, inviteeCredits: count }, state: 'ready' });
      const d = await openDialog();
      expect(d.textContent).toContain(body);
      const wa = [...d.querySelectorAll('a')].find((a) => a.textContent === 'واتساب') as HTMLAnchorElement;
      expect(decodeURIComponent(wa.href)).toContain(`${after}: `);
      act(() => root?.unmount());
      host?.remove();
      useReferral.getState().reset();
    }
  });
});

describe('InviteChip with the shipped default (nothing extra for the new dentist)', () => {
  it('English: the inviter-only sentence and a share message without any offer, for every trigger', async () => {
    for (const trigger of TRIGGERS_ALL) {
      await show({ data: { ...BASE, inviterCredits: 2, inviteeCredits: 0, trigger }, state: 'ready' });
      const d = await openDialog();
      expect(d.textContent).toContain('Invite a colleague, get 2 free credits');
      expect(d.textContent).not.toContain('extra free');
      const wa = [...d.querySelectorAll('a')].find((a) => a.textContent === 'WhatsApp') as HTMLAnchorElement;
      const shared = decodeURIComponent(wa.href);
      expect(shared).toContain('Join with my link: ');
      expect(shared).toContain('ACDEF34');
      expect(shared).not.toContain('extra free');
      act(() => root?.unmount());
      host?.remove();
      useReferral.getState().reset();
    }
  });

  it('Arabic: the inviter-only sentence for every trigger and a share message without any offer', async () => {
    await i18n.changeLanguage('ar');
    const bodies = { register: 'يصلك رصيدك المجاني عندما يسجل زميلك.', first_export: 'يصلك رصيدك المجاني عندما يصدر زميلك أول حالة له.', first_payment: 'يصلك رصيدك المجاني عندما يدفع زميلك أول دفعة.' } as const;
    for (const trigger of TRIGGERS_ALL) {
      await show({ data: { ...BASE, inviteeCredits: 0, trigger }, state: 'ready' });
      const d = await openDialog();
      expect(d.textContent).toContain(bodies[trigger]);
      expect(d.textContent).not.toContain('إضافية');
      const wa = [...d.querySelectorAll('a')].find((a) => a.textContent === 'واتساب') as HTMLAnchorElement;
      const shared = decodeURIComponent(wa.href);
      expect(shared).toContain('انضم عبر رابطي: ');
      expect(shared).toContain('ACDEF34');
      expect(shared).not.toContain('إضافية');
      act(() => root?.unmount());
      host?.remove();
      useReferral.getState().reset();
    }
  });
});

describe('InviteChip shares one request', () => {
  it('several chips on screen cause a single request, and each shows the chip once it arrives', async () => {
    const get = vi.spyOn(referralApi, 'get').mockResolvedValue(BASE);
    await mount(
      <>
        <InviteChip />
        <InviteChip compact />
        <InviteChip />
      </>,
    );
    await act(async () => undefined);
    expect(get).toHaveBeenCalledTimes(1);
    expect(host!.querySelectorAll('[data-invite-chip]')).toHaveLength(3);
  });

  it('a chip mounted later (another page) reuses what is already loaded', async () => {
    const get = vi.spyOn(referralApi, 'get').mockResolvedValue(BASE);
    await mount(<InviteChip />);
    await act(async () => undefined);
    act(() => root?.unmount());
    host?.remove();
    await mount(<InviteChip />);
    expect(chip()).not.toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('shows no chip when the request fails', async () => {
    vi.spyOn(referralApi, 'get').mockRejectedValue(new Error('boom'));
    await mount(<InviteChip />);
    await act(async () => undefined);
    expect(useReferral.getState().state).toBe('error');
    expect(chip()).toBeNull();
  });
});

describe('InviteChip motion', () => {
  it('carries the glow class, and the stylesheet stops the pulse and the sheen under reduced motion', async () => {
    await show({ data: BASE, state: 'ready' });
    expect(chip()!.classList.contains('invite-chip')).toBe(true);
    expect(chip()!.querySelector('.invite-chip-shine')).not.toBeNull();
    // jsdom does not run CSS, so check the rule itself: inside the reduced-motion block the halo has no animation and the sheen is gone.
    const css = readFileSync(join(__dirname, '../../styles/index.css'), 'utf8').replace(/\r\n/g, '\n');
    const start = css.indexOf("html[data-motion='off'] .invite-chip::before");
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, css.indexOf('}\n', css.indexOf('.invite-chip-shine', start)) + 2);
    expect(block).toMatch(/\.invite-chip::before\s*{[^}]*animation:\s*none/);
    expect(block).toMatch(/\.invite-chip-shine\s*{[^}]*display:\s*none/);
    // Calm by design: the halo repeats a few times, not forever (and lasts 1.6 times longer in gentle motion).
    expect(css).toMatch(/animation:\s*invite-halo\s+calc\(2\.4s \* var\(--mk, 1\)\)\s+ease-in-out\s+4;/);
  });
});

describe('InviteDialogHost', () => {
  it('draws the pop-up once even when several parts of the page offer an invite, and closes it when the last one goes', async () => {
    useReferral.setState({ load: vi.fn(async () => undefined), data: BASE, state: 'ready' });
    await mount(
      <>
        <InviteChip />
        <InviteDialogHost data={BASE} />
        <InviteDialogHost data={BASE} />
      </>,
    );
    await openDialog();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    act(() => root?.unmount());
    host?.remove();
    root = host = null;
    expect(useInviteDialog.getState().open).toBe(false);
  });
});
