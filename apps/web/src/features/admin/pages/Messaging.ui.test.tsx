import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminMeResponse } from '@casecapture/shared';
import i18n from '@/i18n';
import { ApiError } from '@/features/auth/api';

const m = {
  segmentsList: vi.fn(),
  segmentsPreview: vi.fn(),
  segmentsCreate: vi.fn(),
  segmentsPatch: vi.fn(),
  segmentsRemove: vi.fn(),
  campaignsList: vi.fn(),
  campaignsGet: vi.fn(),
  campaignsCreate: vi.fn(),
  campaignsPatch: vi.fn(),
  activate: vi.fn(),
  pause: vi.fn(),
  end: vi.fn(),
  duplicate: vi.fn(),
};
vi.mock('../api', () => ({
  adminApi: {
    me: vi.fn(),
    messaging: {
      segments: { list: (...a: unknown[]) => m.segmentsList(...a), preview: (...a: unknown[]) => m.segmentsPreview(...a), create: (...a: unknown[]) => m.segmentsCreate(...a), patch: (...a: unknown[]) => m.segmentsPatch(...a), remove: (...a: unknown[]) => m.segmentsRemove(...a) },
      campaigns: {
        list: (...a: unknown[]) => m.campaignsList(...a),
        get: (...a: unknown[]) => m.campaignsGet(...a),
        create: (...a: unknown[]) => m.campaignsCreate(...a),
        patch: (...a: unknown[]) => m.campaignsPatch(...a),
        activate: (...a: unknown[]) => m.activate(...a),
        pause: (...a: unknown[]) => m.pause(...a),
        end: (...a: unknown[]) => m.end(...a),
        duplicate: (...a: unknown[]) => m.duplicate(...a),
      },
    },
  },
}));

import { useAdmin } from '../access';
import { CAMPAIGNS, CUSTOM_ID, DRAFT, GIFT_ENDED, LIVE, PAUSED, SEGMENTS } from '../messaging/testFixtures';
import { ConfirmHost, ToastHost } from '@/ui/overlays';
import Messaging from './Messaging';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;
let where = '';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  Object.values(m).forEach((f) => f.mockReset());
  m.segmentsList.mockResolvedValue(SEGMENTS);
  m.campaignsList.mockImplementation(async (f: { status?: string; kind?: string } = {}) => ({ ...CAMPAIGNS, items: CAMPAIGNS.items.filter((c) => (!f.status || c.status === f.status) && (!f.kind || c.kind === f.kind)) }));
  m.segmentsPreview.mockResolvedValue({ count: 3, sample: [{ id: 'a', name: 'Dr Mona' }, { id: 'b', name: 'Dr Omar' }, { id: 'c', name: 'Dr Salma' }] });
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
function signIn(role: 'owner' | 'marketing') {
  useAdmin.setState({ status: 'ready', me: { role, permissions: ['messaging.send', 'insights.view'] } as unknown as AdminMeResponse });
}
function Where() {
  const loc = useLocation();
  where = loc.pathname + loc.search;
  return null;
}
async function show(url = '/admin/messaging') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[url]}>
        <Where />
        <Messaging />
        <ConfirmHost />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  await settle();
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));
/** Page text with the no-break spaces of formatted money turned into plain spaces. */
const text = () => (host!.textContent ?? '').replace(/\u00a0/g, ' ');
const rowOf = (name: string) => [...host!.querySelectorAll('tr')].find((r) => r.textContent?.includes(name))!;
const rowText = (name: string) => (rowOf(name).textContent ?? '').replace(/\u00a0/g, ' ');
const find = (root: ParentNode, selector: string, label: RegExp) => [...root.querySelectorAll<HTMLElement>(selector)].find((b) => label.test(b.textContent ?? '') || label.test(b.getAttribute('aria-label') ?? ''));
const click = async (el: HTMLElement | undefined) => {
  expect(el).toBeDefined();
  await act(async () => el!.click());
};

/** Open the ⋯ menu of a row with the keyboard (Radix opens its menu on Enter) and list what it offers. */
async function openMenu(name: string): Promise<string[]> {
  const trigger = rowOf(name).querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await settle();
  return [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent ?? '');
}
async function chooseItem(label: string) {
  await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === label));
  await settle();
}
async function confirmDialogButton(label: RegExp) {
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog).not.toBeNull();
  await click(find(dialog, 'button', label));
  await settle();
}

describe('Messaging: campaigns', () => {
  it('lists every campaign with its kind, who it goes to, status, dates and what it achieved', async () => {
    await show();
    expect(text()).toContain('Messaging');
    for (const c of CAMPAIGNS.items) expect(text()).toContain(c.name);
    const live = rowOf('Live banner');
    expect(live.textContent).toContain('Live');
    expect(live.textContent).toContain('Announcement');
    expect(live.textContent).toContain('Everyone');
    expect(live.textContent).toContain('40');
    expect(live.textContent).toContain('31');
    expect(live.textContent).toContain('no end');
    const ended = rowOf('Gift ended');
    expect(ended.textContent).toContain('Gift');
    expect(rowText('Gift ended')).toContain('7 gifts · EGP 70');
    expect(rowText('Gift ended')).toContain('7 of 10 places used');
    expect(rowOf('Paused one').textContent).toContain('Cairo orthodontists');
    expect(rowOf('Gift draft').textContent).toContain('Used every free case, never paid'); // built-in names are translated
    // headline numbers
    expect(text()).toContain('Live now');
    expect(text()).toContain('EGP 80'); // 7000 + 1000 piasters given
  });

  it('filters by status and type through the address bar', async () => {
    await show('/admin/messaging?status=paused');
    expect(m.campaignsList).toHaveBeenLastCalledWith({ status: 'paused', kind: undefined });
    expect(text()).toContain('Paused one');
    expect(text()).not.toContain('Live banner');
    act(() => root?.unmount());
    host?.remove();
    await show('/admin/messaging?kind=gift');
    expect(m.campaignsList).toHaveBeenLastCalledWith({ status: undefined, kind: 'gift' });
    expect(text()).toContain('Gift live');
    expect(text()).not.toContain('Draft announcement');
  });

  it('shows an empty state, and a retry when the list cannot load', async () => {
    m.campaignsList.mockResolvedValueOnce({ items: [], pricePerCase: 1000 });
    await show();
    expect(text()).toContain('No campaigns yet');
    act(() => root?.unmount());
    host?.remove();
    m.campaignsList.mockRejectedValueOnce(new ApiError(500, 'internal_error', 'x')).mockResolvedValue(CAMPAIGNS);
    await show();
    expect(host!.querySelector('[role="alert"]')).not.toBeNull();
    await click(find(host!, 'button', /Try again/));
    await settle();
    expect(text()).toContain('Live banner');
  });

  it('a live campaign can be paused, ended or copied; pausing needs no question', async () => {
    await show();
    expect(await openMenu('Live banner')).toEqual(['Pause', 'End', 'Make a copy']);
    m.pause.mockResolvedValue({ ...LIVE, status: 'paused' });
    await chooseItem('Pause');
    expect(m.pause).toHaveBeenCalledWith(LIVE.id);
    expect(m.campaignsList.mock.calls.length).toBeGreaterThan(1); // the list was loaded again
  });

  it('starting a draft asks first and then starts it; ending a campaign asks first too', async () => {
    await show();
    expect(await openMenu('Draft announcement')).toEqual(['Edit', 'Start', 'Make a copy', 'End']);
    await chooseItem('Start');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Start “Draft announcement” now?');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('“Everyone”');
    m.activate.mockResolvedValue({ ...DRAFT, status: 'active' });
    await confirmDialogButton(/^Start$/);
    expect(m.activate).toHaveBeenCalledWith(DRAFT.id);
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    expect(await openMenu('Paused one')).toEqual(['Edit', 'Resume', 'Make a copy', 'End']);
    await chooseItem('End');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('End “Paused one”?');
    m.end.mockResolvedValue({ ...PAUSED, status: 'ended' });
    await confirmDialogButton(/^End$/);
    expect(m.end).toHaveBeenCalledWith(PAUSED.id);
  });

  it('starting a gift says how many dentists, how many credits and the most it can cost', async () => {
    await show();
    await openMenu('Gift draft');
    await chooseItem('Start');
    const dialog = document.querySelector('[role="dialog"]')!.textContent!.replace(/\u00a0/g, ' ');
    expect(dialog).toContain('up to 10');
    expect(dialog).toContain('2 free credits');
    expect(dialog).toContain('EGP 200'); // 2 credits x 10 dentists x EGP 10
  });

  it('a refused action says why and keeps the dialog open', async () => {
    await show();
    await openMenu('Draft announcement');
    await chooseItem('Start');
    m.activate.mockRejectedValue(new ApiError(409, 'invalid_status', 'x'));
    await confirmDialogButton(/^Start$/);
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('can’t be changed that way right now');
  });

  it('copying opens the new draft', async () => {
    await show();
    await openMenu('Live banner');
    m.duplicate.mockResolvedValue({ ...LIVE, id: '22222222-0000-4000-8000-000000000001', name: 'Live banner (copy)', status: 'draft' });
    m.campaignsGet.mockResolvedValue({ ...LIVE, id: '22222222-0000-4000-8000-000000000001', name: 'Live banner (copy)', status: 'draft' });
    await chooseItem('Make a copy');
    expect(m.duplicate).toHaveBeenCalledWith(LIVE.id);
    expect(where).toBe('/admin/messaging?campaign=22222222-0000-4000-8000-000000000001');
  });

  it('a marketing person sees gift campaigns but may only pause or end them', async () => {
    signIn('marketing');
    await show();
    expect(await openMenu('Gift draft')).toEqual(['End']);
    expect(GIFT_ENDED.kind).toBe('gift');
  });

  it('...and a live gift can be paused or ended by a marketing person', async () => {
    signIn('marketing');
    await show();
    expect(await openMenu('Gift live')).toEqual(['Pause', 'End']);
  });

  it('"New campaign" and a row open the form in the address bar', async () => {
    await show();
    await click(find(host!, 'button', /New campaign/));
    expect(where).toBe('/admin/messaging?campaign=new');
  });
});

describe('Messaging: segments', () => {
  it('the Segments tab shows the six ready-made groups with live counts and a message link, and the saved segments', async () => {
    await show('/admin/messaging?tab=segments');
    const cards = host!.querySelectorAll('[data-segment-builtin]');
    expect(cards).toHaveLength(6);
    const card = (id: string) => host!.querySelector<HTMLElement>(`[data-segment-builtin="${id}"]`)!;
    expect(card('trial_used_up_unpaid').textContent).toContain('2 dentists');
    expect(card('plan_ends_7d').textContent).toContain('1 dentist');
    expect(card('plan_ends_7d').textContent).not.toContain('1 dentists');
    expect(card('credits_would_save_on_monthly').textContent).toContain('0 dentists');
    // the group of dentists who do not open the app is a WhatsApp list: no message link, and the reason is said
    expect(card('quiet_14d').querySelector('a')).toBeNull();
    expect(card('quiet_14d').textContent).toContain('WhatsApp only');
    expect(text()).toContain('Read-only');
    const custom = host!.querySelector('[data-segment-custom]')!;
    expect(custom.textContent).toContain('Cairo orthodontists');
    expect(custom.textContent).toContain('23 dentists');
    expect(custom.querySelector('a')!.getAttribute('href')).toBe(`/admin/messaging?campaign=new&segment=${CUSTOM_ID}`);
  });

  it('builds and saves a segment: rows, a live count with the first names, then Save', async () => {
    await show('/admin/messaging?tab=segments');
    await click(find(host!, 'button', /New segment/));
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain('Who is in it');
    // name
    const name = dialog.querySelector<HTMLInputElement>('#segment-name')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'Trial dentists');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // the count comes from the server after a short pause
    await act(async () => void (await new Promise((r) => setTimeout(r, 600))));
    expect(m.segmentsPreview).toHaveBeenCalledWith({ rule: { all: [{ field: 'planState', op: 'eq', value: 'trial' }] } });
    expect(dialog.textContent).toContain('This reaches 3 dentists now');
    expect(dialog.textContent).toContain('Dr Mona');
    m.segmentsCreate.mockResolvedValue({});
    await click(find(dialog, 'button', /^Save$/));
    await settle();
    expect(m.segmentsCreate).toHaveBeenCalledWith({ name: 'Trial dentists', description: undefined, rule: { all: [{ field: 'planState', op: 'eq', value: 'trial' }] } });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('will not save without a name, and shows the server\'s answer when a save is refused', async () => {
    await show('/admin/messaging?tab=segments');
    await click(find(host!, 'button', /New segment/));
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    await click(find(dialog, 'button', /^Save$/));
    expect(m.segmentsCreate).not.toHaveBeenCalled();
    expect(dialog.querySelector('[role="alert"]')!.textContent).toContain('Enter a name');
    const name = dialog.querySelector<HTMLInputElement>('#segment-name')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'X');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });
    m.segmentsCreate.mockRejectedValue(new ApiError(409, 'segment_limit', 'x'));
    await click(find(dialog, 'button', /^Save$/));
    await settle();
    expect(dialog.textContent).toContain('up to 50 segments');
  });

  it('deleting a saved segment asks first; a segment still in use says so', async () => {
    await show('/admin/messaging?tab=segments');
    const trigger = host!.querySelector<HTMLButtonElement>('[data-segment-custom] button[aria-haspopup="menu"]')!;
    await act(async () => {
      trigger.focus();
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await settle();
    await chooseItem('Delete');
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Delete “Cairo orthodontists”?');
    m.segmentsRemove.mockRejectedValue(new ApiError(409, 'segment_in_use', 'x'));
    await click(find(dialog, 'button', /^Delete$/));
    await settle();
    expect(m.segmentsRemove).toHaveBeenCalledWith(CUSTOM_ID);
    expect(document.body.textContent).toContain('still uses this segment');
  });
});

describe('Messaging: Arabic', () => {
  it('speaks Arabic, with the right plural forms for counts', async () => {
    await i18n.changeLanguage('ar');
    await show('/admin/messaging?tab=segments');
    const card = (id: string) => host!.querySelector<HTMLElement>(`[data-segment-builtin="${id}"]`)!;
    expect(text()).toContain('مجموعات جاهزة');
    expect(card('plan_ends_7d').textContent).toContain('طبيب واحد');
    expect(card('credits_would_save_on_monthly').textContent).toContain('لا أطباء');
    expect(host!.querySelector('[data-segment-custom]')!.textContent).toContain('23');
    expect(text()).not.toMatch(/console\.messaging/);
    act(() => root?.unmount());
    host?.remove();
    await show('/admin/messaging');
    expect(text()).toContain('المراسلة');
    expect(rowText('Gift ended')).toContain('7 هدايا');
    expect(text()).not.toMatch(/console\.messaging/);
  });
});
