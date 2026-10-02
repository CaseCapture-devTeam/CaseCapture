import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WHATSAPP_TEMPLATES, type AdminMeResponse, type WhatsappItemDto, type WhatsappListResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';

const m = { list: vi.fn(), saveTemplate: vi.fn(), contacted: vi.fn(), segmentsList: vi.fn(), campaignsList: vi.fn() };
vi.mock('../api', () => ({
  adminApi: {
    me: vi.fn(),
    messaging: {
      autopilot: { get: vi.fn(), patch: vi.fn(), saveSettings: vi.fn() },
      segments: { list: (...a: unknown[]) => m.segmentsList(...a) },
      campaigns: { list: (...a: unknown[]) => m.campaignsList(...a) },
      whatsapp: { list: (...a: unknown[]) => m.list(...a), saveTemplate: (...a: unknown[]) => m.saveTemplate(...a), contacted: (...a: unknown[]) => m.contacted(...a) },
    },
  },
}));

import { ToastHost } from '@/ui/overlays';
import { useAdmin } from '../access';
import { CUSTOM_ID, SEGMENTS, builtinId } from '../messaging/testFixtures';
import Messaging from './Messaging';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;
const QUIET = builtinId(5);

const item = (n: number, over: Partial<WhatsappItemDto> = {}): WhatsappItemDto => ({
  userId: `00000000-0000-4000-8000-00000000010${n}`,
  name: `Dr Person ${n}`,
  phone: `+2010000000${n}${n}`,
  specialty: n % 2 ? 'ortho' : 'endo',
  governorate: 'cairo',
  lastActiveAt: new Date(Date.now() - 20 * 86_400_000).toISOString(),
  vars: { name: `Dr Person ${n}`, firstName: `Person${n}`, casesLeft: '1', planEnds: '', inviteLink: 'https://app.example.com/register' },
  contacted: null,
  recent: null,
  ...over,
});
const page = (items: WhatsappItemDto[], over: Partial<WhatsappListResponse> = {}): WhatsappListResponse => ({
  segment: { id: QUIET, name: 'Quiet for 14 days', builtinId: 'quiet_14d' },
  template: { templateEn: 'Hello Dr {{firstName}}, we miss you!', templateAr: 'مرحبًا دكتور {{firstName}}، اشتقنا لك!', language: 'ar' },
  templateSaved: false,
  items,
  total: items.length,
  nextCursor: null,
  recentDays: 7,
  ...over,
});

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  Object.values(m).forEach((f) => f.mockReset());
  m.segmentsList.mockResolvedValue(SEGMENTS);
  m.list.mockResolvedValue(page([item(1), item(2), item(3)]));
  await i18n.changeLanguage('en');
  setWide(true);
  useAdmin.setState({ status: 'ready', me: { role: 'marketing', permissions: ['messaging.send', 'users.view', 'insights.view'] } as unknown as AdminMeResponse });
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
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 40))));
async function show(url = `/admin/messaging?tab=whatsapp&list=${QUIET}`) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[url]}>
        <Messaging />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  await settle();
}
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s/g, ' ');
const text = () => norm(document.body.textContent);
const rowOf = (name: string) => [...host!.querySelectorAll('tr')].find((r) => r.textContent?.includes(name))!;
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
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const chat = (name: string) => rowOf(name).querySelector<HTMLAnchorElement>('a[target="_blank"]')!;
const textOf = (href: string) => decodeURIComponent(href.split('?text=')[1]!);

describe('WhatsApp lists tab', () => {
  it('is only offered to people who may see phone numbers (messaging.send AND users.view)', async () => {
    useAdmin.setState({ me: { role: 'marketing', permissions: ['messaging.send', 'insights.view'] } as unknown as AdminMeResponse });
    await show('/admin/messaging');
    expect([...host!.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).not.toContain('WhatsApp lists');
    act(() => root?.unmount());
    host?.remove();
    await show('/admin/messaging?tab=whatsapp');
    expect(m.list).not.toHaveBeenCalled();
    expect(text()).not.toContain('Dr Person');
  });

  it('lists the dentists with phone, specialty, governorate, last active and why they are in the list; no download is offered', async () => {
    await show();
    expect(m.list).toHaveBeenCalledWith({ segmentId: QUIET, filter: 'all', cursor: null, limit: 25 });
    const row = rowOf('Dr Person 1');
    expect(row.textContent).toContain('+201000000011');
    expect(row.querySelector('[dir="ltr"]')).not.toBeNull();
    expect(row.textContent).toContain('Orthodontics');
    expect(row.textContent).toContain('Cairo');
    expect(row.textContent).toContain('20 days ago');
    expect(row.textContent).toContain('Quiet for two weeks'); // the group's plain name, not its id
    expect(text()).toContain('3 dentists in this list');
    // (the page says in words that the lists cannot be downloaded; there is nothing to click for it)
    expect([...host!.querySelectorAll('button, a')].some((b) => /csv|export|download/i.test((b.textContent ?? '') + (b.getAttribute('aria-label') ?? '') + (b.getAttribute('download') ?? '')))).toBe(false);
    expect(host!.querySelector('a[download]')).toBeNull();
    expect([...host!.querySelectorAll('select option')].map((o) => o.textContent)).toContain('Quiet for two weeks (not in the app)');
  });

  it('the WhatsApp button opens a chat with the message already written, in the list\'s language, with Arabic encoded', async () => {
    await show();
    const a = chat('Dr Person 2');
    expect(a.getAttribute('href')!.startsWith('https://wa.me/201000000022?text=')).toBe(true);
    expect(textOf(a.getAttribute('href')!)).toBe('مرحبًا دكتور Person2، اشتقنا لك!');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a.getAttribute('href')).not.toMatch(/[؀-ۿ ]/);
    expect(a.getAttribute('aria-label')).toBe('Open WhatsApp chat with Dr Person 2');
    // every dentist gets their own name in
    expect(textOf(chat('Dr Person 3').getAttribute('href')!)).toContain('Person3');
  });

  it('marks a dentist as contacted: the button turns into who and when, and a colleague\'s earlier mark is respected', async () => {
    m.contacted.mockResolvedValueOnce({ contacted: { at: new Date().toISOString(), by: { id: 'me', name: 'Mona (marketing)' } }, created: true });
    await show();
    await click(find(rowOf('Dr Person 1'), 'button', /Mark contacted/));
    await settle();
    expect(m.contacted).toHaveBeenCalledWith(QUIET, item(1).userId);
    const row = rowOf('Dr Person 1');
    expect(row.textContent).toContain('Contacted');
    expect(norm(row.textContent)).toMatch(/by Mona \(marketing\)/);
    expect(find(row, 'button', /Mark contacted/)).toBeUndefined();
    expect(text()).toContain('Marked as contacted');
    // someone else got there first
    m.contacted.mockResolvedValueOnce({ contacted: { at: new Date(Date.now() - 3_600_000).toISOString(), by: { id: 'x', name: 'Omar' } }, created: false });
    await click(find(rowOf('Dr Person 2'), 'button', /Mark contacted/));
    await settle();
    expect(text()).toContain('Already marked by Omar');
    expect(norm(rowOf('Dr Person 2').textContent)).toMatch(/by Omar/);
  });

  it('a refused mark says why and changes nothing', async () => {
    m.contacted.mockRejectedValue(new ApiError(409, 'whatsapp_blocked', 'x'));
    await show();
    await click(find(rowOf('Dr Person 3'), 'button', /Mark contacted/));
    await settle();
    expect(text()).toContain('asked not to be contacted on WhatsApp');
    expect(find(rowOf('Dr Person 3'), 'button', /Mark contacted/)).toBeDefined();
  });

  it('warns when a dentist was contacted from another list lately, and shows who contacted them in this one', async () => {
    m.list.mockResolvedValue(
      page([
        item(1, { recent: { at: new Date(Date.now() - 2 * 86_400_000).toISOString(), list: 'One credit left' } }),
        item(2, { contacted: { at: new Date(Date.now() - 86_400_000).toISOString(), by: { id: 'x', name: 'Omar' } } }),
        item(3),
      ]),
    );
    await show();
    expect(rowOf('Dr Person 1').querySelector('[data-recent]')!.textContent).toContain('Contacted 2 days ago from the list “One credit left”');
    expect(rowOf('Dr Person 1').querySelector('[data-recent]')!.getAttribute('role')).toBe('note');
    expect(rowOf('Dr Person 2').querySelector('[data-contacted]')!.textContent).toContain('by Omar');
    expect(rowOf('Dr Person 3').querySelector('[data-recent]')).toBeNull();
    expect(text()).toContain('A dentist contacted from any list in the last 7 days shows a warning.');
  });

  it('"Not contacted yet" asks the server for just those', async () => {
    await show();
    const select = [...host!.querySelectorAll<HTMLSelectElement>('select')].find((s) => [...s.options].some((o) => o.value === 'not_contacted'))!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'not_contacted');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    expect(m.list).toHaveBeenLastCalledWith({ segmentId: QUIET, filter: 'not_contacted', cursor: null, limit: 25 });
  });

  it('pages: "Load more" fetches the next page and adds it', async () => {
    m.list.mockResolvedValueOnce(page([item(1), item(2)], { total: 3, nextCursor: 'next' }));
    m.list.mockResolvedValueOnce(page([item(3)], { total: 3, nextCursor: null }));
    await show();
    expect(text()).toContain('3 dentists in this list');
    await click(find(host!, 'button', /^Load more$/));
    await settle();
    expect(m.list).toHaveBeenLastCalledWith({ segmentId: QUIET, filter: 'all', cursor: 'next', limit: 25 });
    expect(host!.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(find(host!, 'button', /^Load more$/)).toBeUndefined();
  });

  it('shows empty and error states', async () => {
    m.list.mockResolvedValue(page([], { total: 0 }));
    await show();
    expect(text()).toContain('Nobody to contact');
    act(() => root?.unmount());
    host?.remove();
    m.list.mockRejectedValueOnce(new ApiError(500, 'internal_error', 'x')).mockResolvedValue(page([item(1)]));
    await show();
    expect(host!.querySelector('[role="alert"]')).not.toBeNull();
    await click(find(host!, 'button', /Try again/));
    await settle();
    expect(text()).toContain('Dr Person 1');
    act(() => root?.unmount());
    host?.remove();
    await show('/admin/messaging?tab=whatsapp');
    expect(text()).toContain('Choose a list to start');
    expect(m.list).toHaveBeenCalledTimes(3); // nothing is fetched until a list is chosen
  });

  it('opens from an Insights group id (?list=quiet_14d) and from a saved segment id', async () => {
    await show(`/admin/messaging?tab=whatsapp&list=quiet_14d`);
    expect(m.list.mock.calls[0]![0].segmentId).toBe(QUIET);
    act(() => root?.unmount());
    host?.remove();
    m.list.mockClear();
    await show(`/admin/messaging?tab=whatsapp&list=${CUSTOM_ID}`);
    expect(m.list.mock.calls[0]![0].segmentId).toBe(CUSTOM_ID);
  });

  describe('the message template', () => {
    it('starts from the list\'s text, previews it with the first dentist, and refuses a variable that does not exist', async () => {
      await show();
      expect(byId<HTMLTextAreaElement>('wa-template-en').value).toBe('Hello Dr {{firstName}}, we miss you!');
      expect(byId<HTMLTextAreaElement>('wa-template-ar').getAttribute('dir')).toBe('rtl');
      expect(host!.querySelector('[data-template-preview]')!.textContent).toContain('مرحبًا دكتور Person1، اشتقنا لك!');
      expect(text()).toContain('Standard text');
      await write(byId('wa-template-en'), 'Hello {{surname}}');
      expect(host!.querySelector('[data-unknown-variable]')!.textContent).toContain('Not a known variable: {{surname}}');
      expect((find(host!, 'button', /Save message/) as HTMLButtonElement).disabled).toBe(true);
      await write(byId('wa-template-en'), 'Hello {{firstName}}');
      expect(host!.querySelector('[data-unknown-variable]')).toBeNull();
    });

    it('variable buttons put {{name}} into the message at the cursor', async () => {
      await show();
      const area = byId<HTMLTextAreaElement>('wa-template-en');
      await write(area, 'Hi ! Bye');
      await act(async () => {
        area.focus();
        area.setSelectionRange(3, 3);
        area.dispatchEvent(new FocusEvent('focus'));
      });
      await click(find(host!, 'button', /^\{\{casesLeft\}\}$/));
      expect(area.value).toBe('Hi {{casesLeft}}! Bye');
      expect([...host!.querySelectorAll('[role="group"] button')].map((b) => b.textContent)).toEqual(['{{name}}', '{{firstName}}', '{{casesLeft}}', '{{planEnds}}', '{{inviteLink}}']);
    });

    it('saves the message and the language; the WhatsApp buttons then use them', async () => {
      m.saveTemplate.mockResolvedValue({});
      await show();
      await write(byId('wa-template-en'), 'Hi Dr {{firstName}}, {{casesLeft}} left!');
      await click(find(host!, 'button[role="radio"]', /^English$/));
      await click(find(host!, 'button', /Save message/));
      await settle();
      expect(m.saveTemplate).toHaveBeenCalledWith(QUIET, { templateEn: 'Hi Dr {{firstName}}, {{casesLeft}} left!', templateAr: 'مرحبًا دكتور {{firstName}}، اشتقنا لك!', language: 'en' });
      expect(text()).toContain('Message saved');
      expect(textOf(chat('Dr Person 1').getAttribute('href')!)).toBe('Hi Dr Person1, 1 left!');
      expect(text()).toContain('Saved for this list');
    });

    it('shows the server\'s refusal', async () => {
      m.saveTemplate.mockRejectedValue(new ApiError(422, 'validation_failed', 'x', { templateEn: 'template_unknown_variable' }));
      await show();
      await write(byId('wa-template-ar'), 'مرحبا {{firstName}} !');
      await click(find(host!, 'button', /Save message/));
      await settle();
      expect(text()).toContain('uses a variable that does not exist');
    });
  });

  it('Arabic: the tab speaks Arabic, with the right plurals, and no raw keys', async () => {
    await i18n.changeLanguage('ar');
    m.list.mockResolvedValue(page([item(1), item(2)], { total: 2, segment: { id: QUIET, name: 'Quiet', builtinId: 'quiet_14d' } }));
    await show();
    expect(text()).toContain('الرسالة');
    expect(text()).toContain('طبيبان في هذه القائمة');
    expect(text()).toContain('واتساب');
    expect(text()).toContain('علّم بأنه تم التواصل');
    expect(text()).toContain('يظهر تنبيه للطبيب الذي تم التواصل معه من أي قائمة خلال آخر ٧ أيام.');
    expect(text()).not.toMatch(/console\.messaging/);
    expect(chat('Dr Person 1').getAttribute('aria-label')).toBe('فتح محادثة واتساب مع Dr Person 1');
    expect(DEFAULT_WHATSAPP_TEMPLATES.quiet_14d!.ar).toContain('{{firstName}}');
  });

  it('works at phone width: every row becomes a card with the same buttons, each at least 44px', async () => {
    setWide(false);
    await show();
    expect(host!.querySelectorAll('table')).toHaveLength(0);
    const buttons = [...host!.querySelectorAll('a[target="_blank"], button')].filter((b) => /WhatsApp|Mark contacted/.test(b.textContent ?? ''));
    expect(buttons.length).toBeGreaterThanOrEqual(6);
    for (const b of buttons) expect(b.className).toMatch(/min-h-11|h-11|pointer-coarse:h-11/);
    expect(text()).toContain('Dr Person 3');
  });
});
