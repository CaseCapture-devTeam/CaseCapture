import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminMeResponse } from '@casecapture/shared';
import i18n from '@/i18n';

const m = {
  segmentsList: vi.fn(),
  campaignsList: vi.fn(),
  campaignsGet: vi.fn(),
  activate: vi.fn(),
  pause: vi.fn(),
  end: vi.fn(),
  duplicate: vi.fn(),
  status: vi.fn(),
  audience: vi.fn(),
  stats: vi.fn(),
};
vi.mock('../api', () => ({
  adminApi: {
    me: vi.fn(),
    messaging: {
      segments: { list: (...a: unknown[]) => m.segmentsList(...a), preview: vi.fn() },
      campaigns: {
        list: (...a: unknown[]) => m.campaignsList(...a),
        get: (...a: unknown[]) => m.campaignsGet(...a),
        activate: (...a: unknown[]) => m.activate(...a),
        pause: (...a: unknown[]) => m.pause(...a),
        end: (...a: unknown[]) => m.end(...a),
        duplicate: (...a: unknown[]) => m.duplicate(...a),
      },
      email: { status: (...a: unknown[]) => m.status(...a), audience: (...a: unknown[]) => m.audience(...a), stats: (...a: unknown[]) => m.stats(...a) },
    },
  },
}));

import { useAdmin } from '../access';
import { CAMPAIGNS, DRAFT, EMAIL_DRAFT, EMAIL_LIVE, EMAIL_STATUS_OFF, SEGMENTS, emailCampaign, emailStats } from '../messaging/testFixtures';
import { ConfirmHost, ToastHost } from '@/ui/overlays';
import Messaging from './Messaging';

let root: Root | null = null;
let host: HTMLElement | null = null;
let where = '';
const realMatchMedia = window.matchMedia;
const ALL = { ...CAMPAIGNS, items: [...CAMPAIGNS.items, EMAIL_LIVE, EMAIL_DRAFT] };

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  Object.values(m).forEach((f) => f.mockReset());
  m.segmentsList.mockResolvedValue(SEGMENTS);
  m.campaignsList.mockImplementation(async (f: { status?: string; kind?: string } = {}) => ({ ...ALL, items: ALL.items.filter((c) => (!f.status || c.status === f.status) && (!f.kind || c.kind === f.kind)) }));
  m.campaignsGet.mockImplementation(async (id: string) => ALL.items.find((c) => c.id === id));
  m.status.mockResolvedValue(EMAIL_STATUS_OFF);
  m.audience.mockResolvedValue({ eligible: 12, total: 85 });
  m.stats.mockResolvedValue(emailStats());
  await i18n.changeLanguage('en');
  // a wide screen: the campaigns are drawn as a table (a narrow one draws cards)
  window.matchMedia = ((query: string) => ({ matches: query.includes('min-width'), media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
  useAdmin.setState({ status: 'ready', me: { role: 'owner', permissions: ['messaging.send', 'insights.view'] } as unknown as AdminMeResponse });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  useAdmin.getState().reset();
  document.body.innerHTML = '';
});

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
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))));
const text = () => (host!.textContent ?? '').replace(/\u00a0/g, ' ');
const rowOf = (name: string) => [...host!.querySelectorAll('tr')].find((r) => r.textContent?.includes(name))!;
const find = (label: RegExp, selector = 'button') => [...host!.querySelectorAll<HTMLElement>(selector)].find((b) => label.test(b.textContent ?? '') || label.test(b.getAttribute('aria-label') ?? ''));
const click = async (el: HTMLElement | undefined) => {
  expect(el).toBeDefined();
  await act(async () => el!.click());
  await settle();
};

describe('Messaging: email in the campaign list', () => {
  it('lists email campaigns beside the others, with the number sent and the number that failed', async () => {
    await show();
    const live = rowOf('Live email');
    expect(live.textContent).toContain('Email');
    expect(live.textContent).toContain('Live');
    expect(live.textContent).toContain('40');
    expect(live.textContent).toContain('2 failed');
    expect(rowOf('Spring tips').textContent).toContain('Draft');
    // the in-app columns that do not apply to an email show a dash
    expect([...live.querySelectorAll('td')].filter((td) => td.textContent === '—').length).toBeGreaterThanOrEqual(3);
    // the other kinds are still there
    expect(rowOf('Draft announcement')).toBeDefined();
  });

  it('can be filtered by type, and "New email" opens the email form', async () => {
    await show();
    const select = [...host!.querySelectorAll<HTMLSelectElement>('select')].find((s) => [...s.options].some((o) => o.textContent === 'Email'))!;
    expect([...select.options].map((o) => o.textContent)).toEqual(['All', 'Announcement', 'Gift', 'Email']);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'email');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    expect(m.campaignsList).toHaveBeenLastCalledWith({ status: undefined, kind: 'email' });
    expect(where).toContain('kind=email');

    await click(find(/^New email$/));
    expect(where).toContain('campaign=new-email');
    expect(host!.querySelector('#e-subject-en')).not.toBeNull();
    expect(text()).toContain('New email campaign');
  });

  it('opens an email campaign in the email form, and any other campaign in the banner form (read once, not twice)', async () => {
    await show(`/admin/messaging?campaign=${EMAIL_DRAFT.id}`);
    expect(host!.querySelector('#e-subject-en')).not.toBeNull();
    expect((host!.querySelector('#e-subject-en') as HTMLInputElement).value).toBe('New features');
    expect(m.campaignsGet).toHaveBeenCalledTimes(1);
    act(() => root?.unmount());
    host?.remove();
    await show(`/admin/messaging?campaign=${DRAFT.id}`);
    expect(host!.querySelector('#f-title-en')).not.toBeNull();
    expect(host!.querySelector('#e-subject-en')).toBeNull();
  });

  it('Start on an email draft says it does not send anything by itself', async () => {
    m.status.mockResolvedValue({ ...EMAIL_STATUS_OFF, settings: { ...EMAIL_STATUS_OFF.settings, emailEnabled: true } });
    await show();
    const trigger = rowOf('Spring tips').querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
    await act(async () => {
      trigger.focus();
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await settle();
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === 'Start'));
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('It does not send anything by itself');
  });
});

describe('Messaging: the Email tab', () => {
  it('is in the menu, between Campaigns and Autopilot, and opens the settings with the locked banner', async () => {
    await show();
    expect([...host!.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(['Campaigns', 'Email', 'Autopilot', 'Segments']);
    await act(async () => {
      const tab = host!.querySelector<HTMLElement>('[role="tab"]:nth-child(2)')!;
      tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      tab.focus();
      tab.click();
    });
    await settle();
    expect(where).toContain('tab=email');
    expect(host!.querySelector('[data-email-locked]')).not.toBeNull();
    expect(text()).toContain('Email sending');
  });

  it('opens straight from the address, in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await show('/admin/messaging?tab=email');
    expect(text()).toContain('إرسال البريد الإلكتروني');
    expect(text()).toContain('حملات البريد الإلكتروني متوقفة');
    expect(text()).not.toMatch(/console\.messaging/);
  });
});

describe('Messaging: an email campaign that was created from the console', () => {
  it('appears with the email kind label', async () => {
    m.campaignsList.mockResolvedValue({ ...ALL, items: [emailCampaign({ name: 'Only email' })] });
    await show();
    expect(rowOf('Only email').textContent).toContain('Email');
  });
});
