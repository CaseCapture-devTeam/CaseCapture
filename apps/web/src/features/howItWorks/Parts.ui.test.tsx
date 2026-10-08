import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
// The list on screen is the frozen copy (entries.fixture.ts), so a new line in the real list never breaks these tests.
vi.mock('@/features/whatsNew/entries', async () => await import('@/features/whatsNew/entries.fixture'));
import i18n from '@/i18n';
import { usePrefsSettled } from '@/features/prefs/sync';
import { usePulse } from '@/features/pulse/store';
import { closeUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useAppConfig } from '@/features/appconfig/store';

const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: track }));

import HowItWorksPage from './HowItWorksPage';
import { WhatsNewChip } from './WhatsNewChip';
import { SEEN_STORY_VERSION_KEY, SEEN_TEAM_SCENES_KEY, WATCHED_PARTS_KEY } from './logic';
import { readWatchedParts, rememberPartWatched } from './watched';
import { resetAutoShowForTests, useFirstRunStory } from './autoShow';

/**
 * The parts of the story with a real device database: which parts were watched is a device note in the dentist's own database
 * (next to the seen story version), the tab opens on the first part not yet watched, and the first-run and "What's new" links land inside the parts.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
  usePrefsSettled.setState({ settled: true });
  usePulse.setState({ casesElsewhere: 0 });
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  await openUserDb('parts-test');
  resetAutoShowForTests();
  useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'dentist' } as never, licence: null });
  useAppConfig.setState({ config: null });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, onboarded: true, patch: (p) => useSettings.setState(p) });
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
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

const wait = (ms = 30) => act(async () => new Promise((r) => setTimeout(r, ms)));
async function settle() {
  for (let i = 0; i < 6; i++) await wait();
}
/** The sheet leaves with a short animation: wait until it is really gone (at most about a second) before looking. */
async function sheetGone() {
  for (let i = 0; i < 40 && document.querySelector('[role="dialog"]'); i++) await wait();
}
/** Wait until the headline on screen is the expected one: the old text fades out first. */
async function headline(text: string) {
  for (let i = 0; i < 60; i++) {
    if (host!.querySelector('h2')?.textContent === text) return;
    await wait(25);
  }
  throw new Error('headline never became "' + text + '": "' + host!.querySelector('h2')?.textContent + '"');
}
const click = (el: Element | undefined | null) => act(() => (el as HTMLElement).click());
const btn = (label: string | RegExp) =>
  [...host!.querySelectorAll('button')].find((b) => (typeof label === 'string' ? b.getAttribute('aria-label') === label || b.textContent === label : label.test(b.getAttribute('aria-label') ?? b.textContent ?? '')));
const pressed = () => [...host!.querySelectorAll('[data-testid="story-parts"] button')].filter((c) => c.getAttribute('aria-pressed') === 'true').map((c) => c.getAttribute('data-part'));
const ticks = () => [...host!.querySelectorAll('[data-testid="part-watched"]')].map((el) => el.closest('button')!.getAttribute('data-part'));
const current = () => host!.querySelector('[aria-current="step"]')?.getAttribute('data-segment') ?? null;
const segments = () => [...host!.querySelectorAll('[data-segment]')].map((s) => s.getAttribute('data-segment'));
/** A button inside the What's new sheet (a dialog in a portal, outside the host). */
const sheetButton = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === label);

async function mount(url: string, count: number | null = 0) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  function Home() {
    useFirstRunStory(count);
    return <WhatsNewChip caseCount={count} />;
  }
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[url]}>
        <Where />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/how-it-works" element={<HowItWorksPage />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}

describe('the parts the dentist has watched (a device note in their own database)', () => {
  it('a dentist with nothing watched opens on part 1', async () => {
    await mount('/how-it-works');
    expect(pressed()).toEqual(['1']);
    expect(ticks()).toEqual([]);
    expect(current()).toBe('1');
  });

  it('opens on the first part not yet watched, and shows a tick on the ones that were', async () => {
    await kvSet(WATCHED_PARTS_KEY, [1]);
    await mount('/how-it-works');
    expect(pressed()).toEqual(['2']);
    expect(ticks()).toEqual(['1']);
    expect(current()).toBe('14');
  });

  it('with parts 1 and 2 watched it opens on part 3; with all three watched it starts again at part 1', async () => {
    await kvSet(WATCHED_PARTS_KEY, [1, 2]);
    await mount('/how-it-works');
    expect(pressed()).toEqual(['3']);
    expect(ticks()).toEqual(['1', '2']);
    act(() => root!.unmount());
    host!.remove();
    await kvSet(WATCHED_PARTS_KEY, [1, 2, 3]);
    await mount('/how-it-works');
    expect(pressed()).toEqual(['1']);
    expect(ticks()).toEqual(['1', '2', '3']);
  });

  it('a link to a part or a scene wins over what was watched', async () => {
    await kvSet(WATCHED_PARTS_KEY, [1]);
    await mount('/how-it-works?part=3');
    expect(pressed()).toEqual(['3']);
    act(() => root!.unmount());
    host!.remove();
    await mount('/how-it-works?scene=15');
    expect(pressed()).toEqual(['2']);
    expect(current()).toBe('15');
  });

  it('a damaged note counts as nothing watched', async () => {
    await kvSet(WATCHED_PARTS_KEY, 'oops');
    await mount('/how-it-works');
    expect(pressed()).toEqual(['1']);
    expect(await readWatchedParts()).toEqual([]);
  });

  it('playing a part to its end writes the tick to the device note, which the next visit shows', async () => {
    await mount('/how-it-works?scene=13');
    click(btn('Pause'));
    click(btn('Next scene'));
    await settle();
    expect(await kvGet<number[]>(WATCHED_PARTS_KEY, [])).toEqual([3]);
    expect(ticks()).toEqual(['3']);
    act(() => root!.unmount());
    host!.remove();
    await mount('/how-it-works');
    expect(ticks()).toEqual(['3']);
    expect(pressed()).toEqual(['1']);
  });

  it('the note is kept sorted and without doubles, and nothing is saved for a visitor who is signed out', async () => {
    await rememberPartWatched(2);
    await rememberPartWatched(1);
    await rememberPartWatched(2);
    expect(await kvGet<number[]>(WATCHED_PARTS_KEY, [])).toEqual([1, 2]);
    useSession.setState({ status: 'signedOut', user: null });
    await rememberPartWatched(3);
    expect(await kvGet<number[]>(WATCHED_PARTS_KEY, [])).toEqual([1, 2]);
  });

  it('playing part 1 to its end marks the first run as done but not the whole story version; the last part watched marks the version too', async () => {
    useSettings.setState({ onboarded: false });
    await mount('/how-it-works?scene=9');
    click(btn('Pause'));
    click(btn('Next scene'));
    await settle();
    expect(useSettings.getState().onboarded).toBe(true);
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(0);
    act(() => root!.unmount());
    host!.remove();
    await kvSet(WATCHED_PARTS_KEY, [1, 2]);
    await mount('/how-it-works?scene=13');
    click(btn('Pause'));
    click(btn('Next scene'));
    await settle();
    expect(await kvGet<number[]>(WATCHED_PARTS_KEY, [])).toEqual([1, 2, 3]);
    // Version 6 for the common scenes; the team-only scenes (not on offer without Team cases) stay where they were, so switching Team cases on later still offers them.
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(6);
    expect(await kvGet<number>(SEEN_TEAM_SCENES_KEY, 0)).toBe(1);
  });
});

describe('a new dentist and the "What’s new" chip land inside the parts', () => {
  it('a new dentist (no cases, never saw it) is shown part 1 only, which ends on the offer for part 2', async () => {
    useSettings.setState({ onboarded: false });
    await mount('/', 0);
    expect(host!.querySelector('[data-testid="where"]')!.textContent).toBe('/how-it-works?part=1');
    expect(pressed()).toEqual(['1']);
    expect(segments()).toEqual(['1', '2', '3', '4', '5', '6', '23', '7', '8', '9']);
    click(btn('Pause'));
    click(btn(/^Go to scene 10:/));
    click(btn('Next scene'));
    await settle();
    await headline('Next: Treat, follow and share');
    expect(host!.querySelector('[data-testid="where"]')!.textContent).toBe('/how-it-works?part=1');
    // Nothing started by itself: part 1 is the only one with a tick, once it has been watched.
    expect(pressed()).toEqual(['1']);
  });

  it('the chip opens the What’s new sheet, whose button plays what was added since the seen version (3: scenes 18 to 21 and 23 to 25), then the whole story', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 3);
    await mount('/', 2);
    click(host!.querySelector('[data-testid="whats-new"] button'));
    await settle();
    click(sheetButton('Watch the new scenes'));
    await settle();
    expect(host!.querySelector('[data-testid="where"]')!.textContent).toBe('/how-it-works?since=3');
    expect(host!.querySelector('[data-testid="story-news-tag"]')!.textContent).toBe('What’s new');
    expect(segments()).toEqual(['23', '24', '18', '19', '20', '25', '21']);
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(6);
    click(btn('Pause'));
    click(btn(/^Go to scene 7:/));
    click(btn('Next scene'));
    await settle();
    await headline('That’s what’s new');
    click(btn('See the whole story'));
    expect(pressed()).toEqual(['1']);
  });

  it.each([
    { seen: 1, expected: ['23', '14', '24', '18', '19', '20', '15', '10', '11', '25', '16', '17', '12', '21', '13'] },
    { seen: 2, expected: ['23', '14', '24', '18', '19', '20', '15', '25', '16', '17', '21'] },
    { seen: 3, expected: ['23', '24', '18', '19', '20', '25', '21'] },
    { seen: 4, expected: ['23', '24', '25'] },
  ])('seen version $seen: exactly its new scenes, in part order', async ({ seen, expected }) => {
    await kvSet(SEEN_STORY_VERSION_KEY, seen);
    await mount('/', 2);
    click(host!.querySelector('[data-testid="whats-new"] button'));
    await settle();
    click(sheetButton('Watch the new scenes'));
    await settle();
    expect(segments()).toEqual(expected);
  });
});

describe('the permanent "What’s new" door on the How it works page', () => {
  const door = () => host!.querySelector<HTMLButtonElement>('[data-testid="whats-new-open"]');
  const sheet = () => document.querySelector<HTMLElement>('[role="dialog"]');

  it('a signed-in dentist has a quiet “What’s new” button that opens the sheet at any time, and Escape closes it', async () => {
    await mount('/how-it-works');
    expect(door()!.textContent).toBe('What’s new');
    expect(door()!.getAttribute('aria-haspopup')).toBe('dialog');
    expect(door()!.className).toContain('h-11');
    expect(sheet()).toBeNull();
    click(door());
    await settle();
    expect(sheet()!.querySelector('h2')!.textContent).toBe('What’s new');
    expect(track.mock.calls).toEqual([['how_it_works_whats_new']]);
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await sheetGone();
    expect(sheet()).toBeNull();
    // It does not touch the story that is playing.
    expect(pressed()).toEqual(['1']);
  });

  it('is not there for a visitor who is signed out, nor in the clean recording loop', async () => {
    useSession.setState({ status: 'signedOut', user: null });
    await mount('/how-it-works');
    expect(door()).toBeNull();
    act(() => root!.unmount());
    host!.remove();
    useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'dentist' } as never });
    await mount('/how-it-works?loop=1');
    expect(door()).toBeNull();
  });

  it('“Watch the new scenes” switches the player to the playlist on the spot (the page reads its address only once)', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 3);
    await mount('/how-it-works?part=1');
    click(door());
    await settle();
    click(sheetButton('Watch the new scenes'));
    await settle();
    expect(host!.querySelector('[data-testid="where"]')!.textContent).toBe('/how-it-works?part=1');
    expect(host!.querySelector('[data-testid="story-news-tag"]')!.textContent).toBe('What’s new');
    expect(segments()).toEqual(['23', '24', '18', '19', '20', '25', '21']);
    expect(current()).toBe('23');
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(6);
  });

  it('a “Watch” link of a line opens that scene inside its part', async () => {
    await mount('/how-it-works?part=1');
    click(door());
    await settle();
    const links = [...sheet()!.querySelectorAll<HTMLAnchorElement>('a[data-testid="news-watch"]')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/how-it-works?scene=23', '/how-it-works?scene=25', '/how-it-works?scene=24']);
    click(links[1]);
    await sheetGone();
    expect(sheet()).toBeNull();
    expect(host!.querySelector('[data-testid="where"]')!.textContent).toBe('/how-it-works?part=1');
    expect(pressed()).toEqual(['3']);
    expect(current()).toBe('25');
  });
});
