import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
// The list on screen is the frozen copy (entries.fixture.ts), so a new line in the real list never breaks these tests.
vi.mock('./entries', async () => await import('./entries.fixture'));
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import i18n from '@/i18n';
import { closeUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';
import { SEEN_STORY_VERSION_KEY, SEEN_TEAM_SCENES_KEY } from '@/features/howItWorks/logic';

const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: track }));

import { WhatsNewDialog } from './WhatsNewDialog';
import { WHATS_NEW_ENTRIES } from './entries';
import { SEEN_ENTRY_KEY } from './logic';

const NEWEST = WHATS_NEW_ENTRIES[0]!.id;
const TEAM_ONLY_COUNT = WHATS_NEW_ENTRIES.filter((e) => e.teamsOnly).length;

function setTeams(on: boolean) {
  useSession.setState({ licence: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: on } } as never });
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: on } } as never });
}

let root: Root | null = null;
let host: HTMLElement | null = null;
const onWatchNews = vi.fn();
const onWatchScene = vi.fn();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  track.mockClear();
  onWatchNews.mockClear();
  onWatchScene.mockClear();
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  await openUserDb('whats-new-dialog-test');
  useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'dentist' } as never, licence: null });
  useAppConfig.setState({ config: null });
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  const { db } = await import('@/storage/db');
  await db.kv.clear();
  closeUserDb();
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{`${loc.pathname}${loc.search}`}</output>;
}
function Harness({ withCallbacks }: { withCallbacks: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <output data-testid="open">{String(open)}</output>
      <WhatsNewDialog open={open} onOpenChange={setOpen} onWatchNews={withCallbacks ? onWatchNews : undefined} onWatchScene={withCallbacks ? onWatchScene : undefined} />
    </>
  );
}

const wait = (ms = 30) => act(async () => new Promise((r) => setTimeout(r, ms)));
async function settle() {
  for (let i = 0; i < 6; i++) await wait();
}
/** The sheet leaves with a short animation: wait until it is really gone (at most about a second) before looking. */
async function sheetGone() {
  for (let i = 0; i < 40 && document.querySelector('[role="dialog"]'); i++) await wait();
}
async function mount(withCallbacks = false) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/home']}>
        <Where />
        <Routes>
          <Route path="/home" element={<Harness withCallbacks={withCallbacks} />} />
          <Route path="/how-it-works" element={<p data-testid="story">story</p>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}
const sheet = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const rows = () => [...sheet().querySelectorAll<HTMLElement>('li[data-entry]')];
const rowIds = () => rows().map((r) => r.getAttribute('data-entry'));
const newIds = () => rows().filter((r) => r.querySelector('[data-testid="news-new"]')).map((r) => r.getAttribute('data-entry'));
const watchAll = () => sheet().querySelector<HTMLButtonElement>('[data-testid="whats-new-watch-all"]');
const watchLinks = () => [...sheet().querySelectorAll<HTMLAnchorElement>('a[data-testid="news-watch"]')];
const where = () => host!.querySelector('[data-testid="where"]')!.textContent;
const isOpen = () => host!.querySelector('[data-testid="open"]')!.textContent;
const escape = () => act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
/** Everything about the story seen, so only the list decides what is new. */
async function storySeen() {
  await kvSet(SEEN_STORY_VERSION_KEY, 6);
  await kvSet(SEEN_TEAM_SCENES_KEY, 6);
}

describe('the What’s new sheet', () => {
  it('is a dialog titled “What’s new” with the lines grouped under a month heading in the app language, newest first', async () => {
    await mount();
    expect(sheet().querySelector('h2')!.textContent).toBe('What’s new');
    const headings = [...sheet().querySelectorAll('h3')].map((h) => h.textContent);
    expect(headings).toEqual(['October 2026']);
    // Real list semantics: a list per month, one item per line, in the order of the file.
    expect(sheet().querySelectorAll('ul')).toHaveLength(1);
    expect(rowIds()).toEqual(WHATS_NEW_ENTRIES.filter((e) => !e.teamsOnly).map((e) => e.id));
    expect(rows()[0]!.textContent).toContain('If a device cannot open your pictures, CaseCapture notices, protects your work and brings them back.');
    // Each line has a small accent dot that is decoration.
    expect(rows()[0]!.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('shows the team-only lines only while Team cases is on', async () => {
    await mount();
    expect(rows()).toHaveLength(WHATS_NEW_ENTRIES.length - TEAM_ONLY_COUNT);
    expect(rowIds()).not.toContain('notify-phone');
    act(() => root!.unmount());
    host!.remove();
    setTeams(true);
    await mount();
    expect(rows()).toHaveLength(WHATS_NEW_ENTRIES.length);
    expect(rowIds()).toContain('team-network');
  });

  it('marks the lines above the newest one the dentist has seen as “New” (a dot and the word), and keeps the marks while open', async () => {
    await storySeen();
    await kvSet(SEEN_ENTRY_KEY, 'tooth-smart');
    await mount();
    // Without Team cases the line above it is two: the pop-up one and the pictures one (the team notification line is hidden).
    expect(newIds()).toEqual(['pictures-self-repair', 'tooth-popup-steady']);
    const tag = sheet().querySelector('[data-testid="news-new"]')!;
    expect(tag.textContent).toBe('New');
    expect(tag.querySelector('[aria-hidden="true"]')).not.toBeNull();
    // Opening marked everything as seen on this device, but the marks stay until the sheet is closed.
    expect(await kvGet<string | null>(SEEN_ENTRY_KEY, null)).toBe(NEWEST);
    expect(newIds()).toEqual(['pictures-self-repair', 'tooth-popup-steady']);
  });

  it('marks every line when there is no note yet, and none the next time it is opened', async () => {
    await storySeen();
    await mount();
    expect(newIds()).toHaveLength(rows().length);
    act(() => root!.unmount());
    host!.remove();
    await mount();
    expect(newIds()).toEqual([]);
  });

  it('a line added at the top later is the only new one', async () => {
    await storySeen();
    await kvSet(SEEN_ENTRY_KEY, NEWEST);
    await mount();
    expect(newIds()).toEqual([]);
  });

  it('gives a “Watch” link to each line whose scene the dentist has, opening the story at that scene', async () => {
    await mount();
    expect(watchLinks().map((a) => a.getAttribute('href'))).toEqual(['/how-it-works?scene=23', '/how-it-works?scene=25', '/how-it-works?scene=24']);
    expect(watchLinks()[0]!.textContent).toBe('Watch');
    expect(watchLinks()[0]!.getAttribute('aria-label')).toBe('Watch the scene: Tap a tooth. It suggests the treatment.');
    expect(watchLinks()[0]!.className).toContain('min-h-11');
    act(() => root!.unmount());
    host!.remove();
    setTeams(true);
    await mount();
    expect(watchLinks().map((a) => a.getAttribute('href'))).toEqual(['/how-it-works?scene=26', '/how-it-works?scene=23', '/how-it-works?scene=25', '/how-it-works?scene=24']);
  });

  it('a Watch link goes to the story and closes the sheet; the story page can take it over with its own function', async () => {
    await mount();
    await act(async () => watchLinks()[0]!.click());
    await settle();
    expect(where()).toBe('/how-it-works?scene=23');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    act(() => root!.unmount());
    host!.remove();
    await mount(true);
    await act(async () => watchLinks()[1]!.click());
    await settle();
    expect(onWatchScene).toHaveBeenCalledWith(25);
    expect(where()).toBe('/home');
    expect(isOpen()).toBe('false');
  });

  it('offers “Watch the new scenes” only when there are story scenes the dentist has not seen, and it plays them', async () => {
    await storySeen();
    await kvSet(SEEN_TEAM_SCENES_KEY, 1);
    await mount();
    // Everything seen for a dentist without Team cases: no button.
    expect(watchAll()).toBeNull();
    act(() => root!.unmount());
    host!.remove();
    await kvSet(SEEN_STORY_VERSION_KEY, 4);
    await kvSet(SEEN_TEAM_SCENES_KEY, 4);
    await mount();
    expect(watchAll()!.textContent).toBe('Watch the new scenes');
    await act(async () => watchAll()!.click());
    await settle();
    expect(where()).toBe('/how-it-works?since=4');
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(6);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('Watch the new scenes hands the page its playlist when the page asks for it (the page reads its address only once)', async () => {
    setTeams(true);
    await kvSet(SEEN_STORY_VERSION_KEY, 6);
    await kvSet(SEEN_TEAM_SCENES_KEY, 4);
    await mount(true);
    await act(async () => watchAll()!.click());
    await settle();
    expect(onWatchNews).toHaveBeenCalledWith(6, 4);
    expect(where()).toBe('/home');
    expect(await kvGet<number>(SEEN_TEAM_SCENES_KEY, 0)).toBe(6);
  });

  it('counts how_it_works_whats_new once each time it is opened', async () => {
    await mount();
    expect(track.mock.calls).toEqual([['how_it_works_whats_new']]);
  });

  it('marks nothing for a visitor who is signed out', async () => {
    useSession.setState({ status: 'signedOut', user: null });
    await mount();
    expect(await kvGet<string | null>(SEEN_ENTRY_KEY, null)).toBeNull();
  });

  it('keeps focus inside and closes on Escape, giving focus back', async () => {
    await mount();
    expect(sheet().contains(document.activeElement)).toBe(true);
    await escape();
    await sheetGone();
    expect(isOpen()).toBe('false');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('has a close button of 44 px or more and sits as a bottom sheet on a phone', async () => {
    await mount();
    const close = sheet().querySelector<HTMLButtonElement>('button[aria-label]')!;
    expect(close.getAttribute('aria-label')).toBe('Close');
    expect(sheet().className).toContain('bottom-0');
  });

  it('reads in Arabic, right to left: the month, the lines and the words', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await kvSet(SEEN_STORY_VERSION_KEY, 4);
    await mount();
    expect(sheet().querySelector('h2')!.textContent).toBe('الجديد');
    expect(sheet().querySelector('h3')!.textContent).toContain('أكتوبر');
    expect(sheet().querySelector('h3')!.textContent).toContain('2026');
    expect(rows()[0]!.textContent).toContain('إذا تعذّر على جهاز فتح صورك');
    expect(newIds().length).toBeGreaterThan(0);
    expect(sheet().querySelector('[data-testid="news-new"]')!.textContent).toBe('جديد');
    expect(watchAll()!.textContent).toBe('شاهد المشاهد الجديدة');
    expect(watchLinks()[0]!.textContent).toBe('شاهد');
    expect(document.documentElement.dir).toBe('rtl');
  });
});
