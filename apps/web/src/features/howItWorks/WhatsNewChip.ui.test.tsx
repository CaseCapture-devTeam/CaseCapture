import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { usePrefsSettled } from '@/features/prefs/sync';
import { usePulse } from '@/features/pulse/store';
import { closeUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: track }));

import { WhatsNewChip } from './WhatsNewChip';
import { SEEN_STORY_VERSION_KEY, STORY_VERSION, WHATS_NEW_SCENE } from './logic';
import { markStoryWatched, markWhatsNewSeen, resetAutoShowForTests, useFirstRunStory } from './autoShow';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  track.mockClear();
  // The account's preferences have arrived and the server counted no cases anywhere else: a dentist who really is new.
  usePrefsSettled.setState({ settled: true });
  usePulse.setState({ casesElsewhere: 0 });
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  await openUserDb('whats-new-test');
  resetAutoShowForTests();
  useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'dentist' } as never });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, onboarded: true, patch: (p) => useSettings.setState(p) });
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

const chip = () => host!.querySelector<HTMLElement>('[data-testid="whats-new"]');
const wait = (ms = 30) => act(async () => new Promise((r) => setTimeout(r, ms)));
/** The chip waits for the device note to be read, so give the (fast, local) database a moment before judging "hidden". */
async function settle() {
  for (let i = 0; i < 6; i++) await wait();
}

async function mount(caseCount: number | null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={['/']}>
        <Where />
        <Routes>
          <Route path="/" element={<WhatsNewChip caseCount={caseCount} />} />
          <Route path="/how-it-works" element={<p data-testid="story">story</p>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}

describe('the "See what\'s new" chip on Home', () => {
  it('shows for a dentist who is past the first run, has a case, and has not seen this version', async () => {
    // The dentist saw version 3 of the story (scenes 1 to 17): the chip opens at the first new scene, 18.
    await kvSet(SEEN_STORY_VERSION_KEY, 3);
    await mount(2);
    expect(chip()).not.toBeNull();
    const link = chip()!.querySelector<HTMLAnchorElement>('a')!;
    expect(link.textContent).toBe('See what’s new');
    expect(link.getAttribute('href')).toBe(`/how-it-works?scene=${WHATS_NEW_SCENE}`);
    expect(link.getAttribute('href')).toBe('/how-it-works?scene=18');
    // 44px tall, with an icon that is decoration, and a close button that is named.
    expect(chip()!.className).toContain('h-11');
    expect(link.className).toContain('h-full');
    expect(link.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    const close = chip()!.querySelector<HTMLButtonElement>('button')!;
    expect(close.getAttribute('aria-label')).toBe('Dismiss');
    expect(close.className).toContain('size-11');
  });

  it('after version 2 it opens at scene 14: the first scene of the version they have not seen', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 2);
    await mount(2);
    expect(chip()!.querySelector('a')!.getAttribute('href')).toBe('/how-it-works?scene=14');
  });

  it('also shows when an older version (1) was seen, and opens at scene 10: the first scene they have not seen', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 1);
    await mount(1);
    expect(chip()).not.toBeNull();
    expect(chip()!.querySelector('a')!.getAttribute('href')).toBe('/how-it-works?scene=10');
  });

  it('with no note at all (past the first run before the note existed) it opens at scene 10 too', async () => {
    await mount(1);
    expect(chip()!.querySelector('a')!.getAttribute('href')).toBe('/how-it-works?scene=10');
  });

  it('is hidden while the settings have not loaded', async () => {
    useSettings.setState({ loaded: false });
    await mount(2);
    expect(chip()).toBeNull();
  });

  it('is hidden in the first-run flow (the dentist is not onboarded yet)', async () => {
    useSettings.setState({ onboarded: false });
    await mount(2);
    expect(chip()).toBeNull();
  });

  it('is hidden with no case, and while the case list is loading', async () => {
    await mount(0);
    expect(chip()).toBeNull();
    act(() => root!.unmount());
    host!.remove();
    await mount(null);
    expect(chip()).toBeNull();
  });

  it('is hidden once this version (4) has been seen, and shown for seen versions 0, 1, 2 and 3', async () => {
    for (const seen of [0, 1, 2, 3]) {
      await kvSet(SEEN_STORY_VERSION_KEY, seen);
      await mount(2);
      expect(chip(), `seen ${seen}`).not.toBeNull();
      act(() => root!.unmount());
      host!.remove();
    }
    await kvSet(SEEN_STORY_VERSION_KEY, 4);
    await mount(2);
    expect(chip()).toBeNull();
  });

  it('is hidden once this version has been seen', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, STORY_VERSION);
    await mount(2);
    expect(chip()).toBeNull();
  });

  it('tapping it opens the story at scene 18 and marks this version seen', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 3);
    await mount(2);
    await act(async () => chip()!.querySelector<HTMLAnchorElement>('a')!.click());
    await settle();
    expect(host!.querySelector('[data-testid="where"]')!.textContent).toBe('/how-it-works?scene=18');
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(STORY_VERSION);
    expect(STORY_VERSION).toBe(4);
    expect(chip()).toBeNull();
  });

  it('counts how_it_works_whats_new once when the chip is tapped, not when it is shown or closed', async () => {
    await mount(2);
    expect(track).not.toHaveBeenCalled();
    await act(async () => chip()!.querySelector<HTMLAnchorElement>('a')!.click());
    await settle();
    expect(track.mock.calls).toEqual([['how_it_works_whats_new']]);
  });

  it('the close button counts nothing', async () => {
    await mount(2);
    await act(async () => chip()!.querySelector<HTMLButtonElement>('button')!.click());
    await settle();
    expect(track).not.toHaveBeenCalled();
  });

  it('the small close button marks it seen too, and the dentist stays on Home', async () => {
    await mount(2);
    await act(async () => chip()!.querySelector<HTMLButtonElement>('button')!.click());
    await settle();
    expect(host!.querySelector('[data-testid="where"]')!.textContent).toBe('/');
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(STORY_VERSION);
    expect(chip()).toBeNull();
  });

  it('once seen it does not come back on the next visit', async () => {
    await mount(2);
    await act(async () => chip()!.querySelector<HTMLButtonElement>('button')!.click());
    await settle();
    act(() => root!.unmount());
    host!.remove();
    await mount(2);
    expect(chip()).toBeNull();
  });

  it('reads in Arabic, right to left', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await mount(2);
    expect(chip()!.querySelector('a')!.textContent).toBe('اطّلع على الجديد');
    expect(chip()!.querySelector('button')!.getAttribute('aria-label')).toBe('إغلاق');
  });
});

describe('remembering the seen version', () => {
  function Home({ count }: { count: number | null }) {
    useFirstRunStory(count);
    return <WhatsNewChip caseCount={count} />;
  }

  it('the first-run story marks this version seen, so a brand-new dentist never sees the chip', async () => {
    useSettings.setState({ onboarded: false });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () =>
      root!.render(
        <MemoryRouter initialEntries={['/']}>
          <Where />
          <Routes>
            <Route path="/" element={<Home count={0} />} />
            <Route path="/how-it-works" element={<p>story</p>} />
          </Routes>
        </MemoryRouter>,
      ),
    );
    await settle();
    expect(host.querySelector('[data-testid="where"]')!.textContent).toBe('/how-it-works');
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(STORY_VERSION);
    // Later, once they are past the first run and have a case, the chip stays away.
    useSettings.setState({ onboarded: true });
    act(() => root!.unmount());
    host.remove();
    await mount(1);
    expect(chip()).toBeNull();
  });

  it('a dentist who already worked with cases before this update (never onboarded) is noted as past the first run and still gets the chip', async () => {
    useSettings.setState({ onboarded: false });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () =>
      root!.render(
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<Home count={5} />} />
          </Routes>
        </MemoryRouter>,
      ),
    );
    await settle();
    expect(useSettings.getState().onboarded).toBe(true);
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(0);
    expect(chip()).not.toBeNull();
  });

  it('finishing or skipping the story marks both notes; nothing is saved for a signed-out visitor; an older note is raised, a newer one kept', async () => {
    useSettings.setState({ onboarded: false });
    markStoryWatched();
    await settle();
    expect(useSettings.getState().onboarded).toBe(true);
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(STORY_VERSION);

    await kvSet(SEEN_STORY_VERSION_KEY, 7);
    await markWhatsNewSeen();
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(7);

    await kvSet(SEEN_STORY_VERSION_KEY, 0);
    useSession.setState({ status: 'signedOut', user: null });
    await markWhatsNewSeen();
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(0);
  });
});
