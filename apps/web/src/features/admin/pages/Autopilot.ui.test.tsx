import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTOPILOT_KEYS, AUTOPILOT_TEMPLATES, type AdminMeResponse, type AutopilotKey, type AutopilotResponse, type AutopilotRuleDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';

const m = { get: vi.fn(), patch: vi.fn(), saveSettings: vi.fn(), segmentsList: vi.fn(), campaignsList: vi.fn() };
vi.mock('../api', () => ({
  adminApi: {
    me: vi.fn(),
    messaging: {
      autopilot: { get: (...a: unknown[]) => m.get(...a), patch: (...a: unknown[]) => m.patch(...a), saveSettings: (...a: unknown[]) => m.saveSettings(...a) },
      segments: { list: (...a: unknown[]) => m.segmentsList(...a) },
      campaigns: { list: (...a: unknown[]) => m.campaignsList(...a) },
      whatsapp: { list: vi.fn(), saveTemplate: vi.fn(), contacted: vi.fn() },
    },
  },
}));

import { ConfirmHost, ToastHost } from '@/ui/overlays';
import { useAdmin } from '../access';
import { SEGMENTS } from '../messaging/testFixtures';
import Messaging from './Messaging';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

const rule = (key: AutopilotKey, over: Partial<AutopilotRuleDto> = {}): AutopilotRuleDto => ({
  key,
  enabled: false,
  builtinId: AUTOPILOT_TEMPLATES[key].audience.builtinId ?? null,
  content: AUTOPILOT_TEMPLATES[key].content,
  cooldownDays: AUTOPILOT_TEMPLATES[key].cooldownDays,
  giftCredits: 0,
  monthlyGiftCap: null,
  needsInvites: key === 'first_export_invite',
  audienceCount: 3,
  stats: { delivered: 0, seen: 0, clicked: 0, dismissed: 0, gifted: 0, giftTotal: 0 },
  isDefault: true,
  updatedAt: '2026-10-02T00:00:00.000Z',
  ...over,
});
const response = (over: Partial<AutopilotResponse> = {}, rules: Partial<Record<AutopilotKey, Partial<AutopilotRuleDto>>> = {}): AutopilotResponse => ({
  rules: AUTOPILOT_KEYS.map((k) => rule(k, rules[k])),
  whatsappOnly: [
    { id: 'quiet_14d', count: 5 },
    { id: 'never_created_case', count: 1 },
  ],
  referralsEnabled: true,
  pricePerCase: 1000,
  settings: { frequencyHours: 24, maxPopups: 1, maxBanners: 1, whatsappRecentDays: 7 },
  ...over,
});

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  Object.values(m).forEach((f) => f.mockReset());
  m.get.mockResolvedValue(response());
  m.segmentsList.mockResolvedValue(SEGMENTS);
  await i18n.changeLanguage('en');
  setWide(true);
  signIn('owner');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  useAdmin.getState().reset();
  document.body.innerHTML = '';
});

function setWide(wide: boolean) {
  window.matchMedia = ((query: string) => ({ matches: wide && query.includes('min-width'), media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
}
function signIn(role: 'owner' | 'marketing', extra: string[] = []) {
  useAdmin.setState({ status: 'ready', me: { role, permissions: ['messaging.send', 'insights.view', ...extra] } as unknown as AdminMeResponse });
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 40))));
async function show(url = '/admin/messaging?tab=autopilot') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[url]}>
        <Messaging />
        <ConfirmHost />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  await settle();
}
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s/g, ' ');
const text = () => norm(host!.textContent) + ' ' + norm(document.body.textContent);
const card = (key: string) => host!.querySelector<HTMLElement>(`[data-autopilot-rule="${key}"]`)!;
const find = (root: ParentNode, selector: string, label: RegExp) => [...root.querySelectorAll<HTMLElement>(selector)].find((b) => label.test(b.textContent ?? '') || label.test(b.getAttribute('aria-label') ?? ''));
const click = async (el: HTMLElement | undefined | null) => {
  expect(el).toBeTruthy();
  await act(async () => el!.click());
};
async function write(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

describe('Autopilot tab', () => {
  it('shows the five rules, each in plain words ("When ... Show ..."), switched off, with how many dentists fit now and when it shows again', async () => {
    await show();
    const cards = [...host!.querySelectorAll('[data-autopilot-rule]')];
    expect(cards.map((c) => c.getAttribute('data-autopilot-rule'))).toEqual([...AUTOPILOT_KEYS]);
    const c = card('trial_finished');
    expect(c.textContent).toContain('Free cases finished');
    expect(c.textContent).toContain('When a dentist has used every free case and has never paid');
    expect(c.textContent).toContain('Show Pop-up: “Your free cases are finished”');
    expect(c.textContent).toContain('Off');
    expect(c.textContent).toContain('3 dentists fit now');
    expect(c.textContent).toContain('Again after 7 days');
    expect(c.querySelector('button[role="switch"]')!.getAttribute('aria-checked')).toBe('false');
    expect(c.querySelector('button[role="switch"]')!.closest('label')!.textContent).toContain('Switch Free cases finished on or off');
    expect(card('plan_ending_3d').textContent).toContain('Banner');
    expect(card('one_credit_left').textContent).toContain('Again after 14 days');
    expect(card('first_export_invite').textContent).toContain('Shows only while invites are on');
  });

  it('has no rule for the dentists who do not open the app, and says so: they are WhatsApp lists', async () => {
    await show();
    expect(host!.querySelector('[data-autopilot-rule="quiet_14d"]')).toBeNull();
    expect(host!.querySelector('[data-autopilot-rule="never_created_case"]')).toBeNull();
    const section = host!.querySelector<HTMLElement>('[data-whatsapp-only]')!;
    expect(section.querySelectorAll('[data-whatsapp-only-group]')).toHaveLength(2);
    expect(section.textContent).toContain('Quiet for two weeks');
    expect(section.textContent).toContain('5 dentists');
    expect(section.textContent).toContain('WhatsApp only');
    expect(section.textContent).toContain('do not open the app');
    expect(text()).toContain('A message inside the app would never reach them');
    // the link to the list needs the permission that shows phone numbers
    expect(section.querySelector('a')).toBeNull();
    act(() => root?.unmount());
    host?.remove();
    signIn('owner', ['users.view']);
    await show();
    expect(host!.querySelector('[data-whatsapp-only-group="quiet_14d"] a')!.getAttribute('href')).toBe('/admin/messaging?tab=whatsapp&list=quiet_14d');
  });

  it('what each rule did in the last 30 days, and a gift rule\'s money', async () => {
    m.get.mockResolvedValue(response({}, { one_credit_left: { stats: { delivered: 12, seen: 9, clicked: 4, dismissed: 3, gifted: 5, giftTotal: 5000 }, giftCredits: 1, monthlyGiftCap: 20 } }));
    await show();
    const c = card('one_credit_left');
    expect(c.textContent).toContain('Last 30 days');
    expect(c.textContent).toMatch(/Delivered\s*12/);
    expect(c.textContent).toMatch(/Seen\s*9/);
    expect(c.textContent).toMatch(/Clicked\s*4/);
    expect(norm(c.textContent)).toContain('5 · EGP 50');
    expect(c.textContent).toContain('Gift: 1 credits, 20 a month at most');
    expect(c.textContent).toContain('Once per dentist (it gives a gift)');
  });

  it('switches a rule on and off with one tap (no gift: no question)', async () => {
    m.patch.mockResolvedValue(rule('plan_ending_3d', { enabled: true }));
    await show();
    await click(card('plan_ending_3d').querySelector('button[role="switch"]'));
    expect(m.patch).toHaveBeenCalledWith('plan_ending_3d', { enabled: true });
    expect(text()).toContain('Rule switched on');
    expect(m.get.mock.calls.length).toBeGreaterThan(1); // the list is loaded again
  });

  it('a rule that gives a gift asks the owner first, with what it can cost a month; anyone else is told it is the owner\'s call', async () => {
    m.get.mockResolvedValue(response({}, { trial_finished: { giftCredits: 2, monthlyGiftCap: 50 } }));
    await show();
    await click(card('trial_finished').querySelector('button[role="switch"]'));
    expect(m.patch).not.toHaveBeenCalled();
    expect(norm(dialog().textContent)).toContain('Switch on “Free cases finished”?');
    expect(norm(dialog().textContent)).toContain('2 free credits');
    expect(norm(dialog().textContent)).toContain('up to 50 dentists a month');
    expect(norm(dialog().textContent)).toContain('up to EGP 1,000 a month'); // 2 credits x 50 dentists x EGP 10
    m.patch.mockResolvedValue({});
    await click(find(dialog(), 'button', /^Switch on$/));
    await settle();
    expect(m.patch).toHaveBeenCalledWith('trial_finished', { enabled: true });

    act(() => root?.unmount());
    host?.remove();
    m.patch.mockClear();
    signIn('marketing');
    await show();
    await click(card('trial_finished').querySelector('button[role="switch"]'));
    expect(m.patch).not.toHaveBeenCalled();
    expect(text()).toContain('only the owner can switch it on');
    // switching a rule OFF is always allowed
    act(() => root?.unmount());
    host?.remove();
    m.get.mockResolvedValue(response({}, { trial_finished: { giftCredits: 2, monthlyGiftCap: 50, enabled: true } }));
    m.patch.mockResolvedValue({});
    await show();
    await click(card('trial_finished').querySelector('button[role="switch"]'));
    expect(m.patch).toHaveBeenCalledWith('trial_finished', { enabled: false });
  });

  it('a rule whose button is "invite" says when invites are switched off', async () => {
    m.get.mockResolvedValue(response({ referralsEnabled: false }));
    await show();
    expect(card('first_export_invite').textContent).toContain('Invites are off, so this rule waits');
  });

  describe('editing a rule', () => {
    it('opens with the rule\'s text, shows the real banner as a live preview, and saves text without touching the gift (for anyone but the owner)', async () => {
      signIn('marketing');
      m.patch.mockResolvedValue({});
      await show();
      await click(find(card('plan_ending_3d'), 'button', /^Edit$/));
      expect(byId<HTMLInputElement>('rule-title-en').value).toBe('Your plan ends in a few days');
      expect(byId<HTMLInputElement>('rule-title-ar').getAttribute('dir')).toBe('rtl');
      const preview = dialog().querySelector('[data-rule-preview]')!;
      expect(preview.querySelector('[data-announcement-banner]')).not.toBeNull();
      await write(byId('rule-title-en'), 'Renew your plan');
      expect(preview.textContent).toContain('Renew your plan');
      // a person who is not the owner sees no gift fields, only why
      expect(byId('rule-gift')).toBeNull();
      expect(dialog().textContent).toContain('Only the owner can add a gift to a rule.');
      await write(byId('rule-cooldown'), '10');
      await click(find(dialog(), 'button', /^Save$/));
      await settle();
      const [key, body] = m.patch.mock.calls[0]!;
      expect(key).toBe('plan_ending_3d');
      expect(body.content.titleEn).toBe('Renew your plan');
      expect(body.cooldownDays).toBe(10);
      expect(body).not.toHaveProperty('giftCredits');
      expect(text()).toContain('Rule saved');
    });

    it('the Save button stays off until something changed; Reset brings the standard text back', async () => {
      await show();
      await click(find(card('one_credit_left'), 'button', /^Edit$/));
      const save = () => find(dialog(), 'button', /^Save$/) as HTMLButtonElement;
      expect(save().disabled).toBe(true);
      await write(byId('rule-body-en'), 'Something else');
      expect(save().disabled).toBe(false);
      await click(find(dialog(), 'button', /Reset the text/));
      expect(byId<HTMLTextAreaElement>('rule-body-en').value).toBe(AUTOPILOT_TEMPLATES.one_credit_left.content.bodyEn);
      expect(save().disabled).toBe(true);
    });

    it('the owner sets a gift: a cost line (per dentist and per month), a monthly limit is required, and the server\'s refusals are shown', async () => {
      await show();
      await click(find(card('would_save_on_monthly'), 'button', /^Edit$/));
      await write(byId('rule-gift'), '2');
      await click(find(dialog(), 'button', /^Save$/));
      expect(m.patch).not.toHaveBeenCalled();
      expect(dialog().textContent).toContain('A gift needs a limit on how many dentists can get it.');
      await write(byId('rule-cap'), '50');
      const cost = norm(dialog().querySelector('[data-cost-line]')!.textContent);
      expect(cost).toBe('Gift per dentist: 2 credits = EGP 20. At most 50 gifts a month = up to EGP 1,000 a month.');
      m.patch.mockRejectedValueOnce(new ApiError(403, 'owner_required', 'x'));
      await click(find(dialog(), 'button', /^Save$/));
      await settle();
      expect(m.patch.mock.calls[0]![1]).toMatchObject({ giftCredits: 2, monthlyGiftCap: 50, cooldownDays: 30 });
      expect(dialog().textContent).toContain('Only an owner can do this.');
      m.patch.mockResolvedValue({});
      await click(find(dialog(), 'button', /^Save$/));
      await settle();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it('checks the text before sending anything, with plain sentences', async () => {
      await show();
      await click(find(card('trial_finished'), 'button', /^Edit$/));
      await write(byId('rule-title-ar'), '');
      await write(byId('rule-cooldown'), '0');
      await write(byId('rule-body-en'), 'x'.repeat(10));
      await click(find(dialog(), 'button', /^Save$/));
      expect(m.patch).not.toHaveBeenCalled();
      expect(dialog().textContent).toContain('Write a title (up to 80 characters).');
      expect(dialog().textContent).toContain('Enter a whole number of days from 1 to 365.');
    });

    it('a gift rule is shown once per dentist, so the waiting time is explained as not applying', async () => {
      m.get.mockResolvedValue(response({}, { one_credit_left: { giftCredits: 1, monthlyGiftCap: 5 } }));
      await show();
      await click(find(card('one_credit_left'), 'button', /^Edit$/));
      expect(dialog().textContent).toContain('shown once per dentist, so this waiting time does not apply');
    });
  });

  describe('limits: how often a dentist gets a new message', () => {
    it('shows the limits, saves changed ones, and refuses nonsense in plain words', async () => {
      await show();
      const limits = host!.querySelector('[data-limits]')!;
      expect(byId<HTMLInputElement>('limit-frequencyHours').value).toBe('24');
      expect(byId<HTMLInputElement>('limit-maxPopups').value).toBe('1');
      expect(byId<HTMLInputElement>('limit-maxBanners').value).toBe('1');
      expect(byId<HTMLInputElement>('limit-whatsappRecentDays').value).toBe('7');
      expect(limits.closest('section')!.textContent).toContain('How often a dentist gets a new message');
      const save = () => [...limits.closest('section')!.querySelectorAll('button')].find((b) => b.textContent === 'Save') as HTMLButtonElement;
      expect(save().disabled).toBe(true);
      await write(byId('limit-frequencyHours'), '0');
      await click(save());
      expect(m.saveSettings).not.toHaveBeenCalled();
      expect(limits.textContent).toContain('Use a whole number of hours from 1 to 168.');
      await write(byId('limit-frequencyHours'), '12');
      await write(byId('limit-maxBanners'), '2');
      m.saveSettings.mockResolvedValue({});
      await click(save());
      await settle();
      expect(m.saveSettings).toHaveBeenCalledWith({ frequencyHours: 12, maxPopups: 1, maxBanners: 2, whatsappRecentDays: 7 });
      expect(text()).toContain('Limits saved');
    });
  });

  it('shows a retry when the rules cannot load', async () => {
    m.get.mockRejectedValueOnce(new ApiError(500, 'internal_error', 'x')).mockResolvedValue(response());
    await show();
    expect(host!.querySelector('[role="alert"]')).not.toBeNull();
    await click(find(host!, 'button', /Try again/));
    await settle();
    expect(host!.querySelectorAll('[data-autopilot-rule]')).toHaveLength(5);
  });

  it('the tab is in the menu of the Messaging page, and the WhatsApp tab is not offered without the phone-number permission', async () => {
    await show('/admin/messaging');
    const tabs = [...host!.querySelectorAll('[role="tab"]')].map((t) => t.textContent);
    expect(tabs).toEqual(['Campaigns', 'Email', 'Autopilot', 'Segments']);
    act(() => root?.unmount());
    host?.remove();
    signIn('marketing', ['users.view']);
    await show('/admin/messaging');
    expect([...host!.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(['Campaigns', 'Email', 'Autopilot', 'Segments', 'WhatsApp lists']);
  });

  describe('Arabic', () => {
    it('speaks Arabic, with the right plurals, and no raw keys', async () => {
      await i18n.changeLanguage('ar');
      m.get.mockResolvedValue(response({}, { plan_ending_3d: { audienceCount: 1, cooldownDays: 1 }, one_credit_left: { audienceCount: 2, cooldownDays: 2 }, trial_finished: { audienceCount: 11, cooldownDays: 3 }, would_save_on_monthly: { audienceCount: 0 } }));
      await show();
      expect(text()).toContain('انتهت الحالات المجانية');
      expect(card('plan_ending_3d').textContent).toContain('طبيب واحد يطابقها الآن');
      expect(card('plan_ending_3d').textContent).toContain('مرة أخرى بعد يوم واحد');
      expect(card('one_credit_left').textContent).toContain('طبيبان يطابقانها الآن');
      expect(card('one_credit_left').textContent).toContain('مرة أخرى بعد يومين');
      expect(card('trial_finished').textContent).toContain('طبيبًا يطابقونها الآن');
      expect(card('trial_finished').textContent).toContain('مرة أخرى بعد ٣ أيام');
      expect(card('would_save_on_monthly').textContent).toContain('لا يطابقها أي طبيب الآن');
      expect(host!.querySelector('[data-whatsapp-only]')!.textContent).toContain('واتساب فقط');
      expect(text()).not.toMatch(/console\.messaging/);
      await click(find(card('plan_ending_3d'), 'button', /تعديل/));
      expect(dialog().textContent).toContain('تعديل: الباقة على وشك الانتهاء');
      expect(byId<HTMLInputElement>('rule-title-ar').getAttribute('dir')).toBe('rtl');
      expect(text()).not.toMatch(/console\.messaging/);
    });
  });
});
