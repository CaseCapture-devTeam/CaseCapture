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
/** The owner's Team cases switch as the app reads it: on only when both the licence card and the public config say so. */
function setTeams(licence: boolean, config: boolean) {
  useSession.setState({ licence: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: licence } } as never });
  useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: config } } as never });
}

/** Without the switch (the default) the story stays at version 4 with 21 scenes. */
const V_PLAIN = 4;
const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: track }));

import { WhatsNewChip } from './WhatsNewChip';
import { SEEN_STORY_VERSION_KEY, STORY_VERSION } from './logic';
import { useAppConfig } from '@/features/appconfig/store';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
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
  useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'dentist' } as never, licence: null });
  useAppConfig.setState({ config: null });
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
    // The dentist saw version 3 of the story (scenes 1 to 17): the chip opens the short "What's new" playlist of what was added after it (scenes 18 to 21).
    await kvSet(SEEN_STORY_VERSION_KEY, 3);
    await mount(2);
    expect(chip()).not.toBeNull();
    const link = chip()!.querySelector<HTMLAnchorElement>('a')!;
    expect(link.textContent).toBe('See what’s new');
    expect(link.getAttribute('href')).toBe('/how-it-works?since=3');
    // 44px tall, with an icon that is decoration, and a close button that is named.
    expect(chip()!.className).toContain('h-11');
    expect(link.className).toContain('h-full');
    expect(link.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    const close = chip()!.querySelector<HTMLButtonElement>('button')!;
    expect(close.getAttribute('aria-label')).toBe('Dismiss');
    expect(close.className).toContain('size-11');
  });

  it('after version 2 it opens the playlist since version 2 (scenes 14 to 21)', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 2);
    await mount(2);
    expect(chip()!.querySelector('a')!.getAttribute('href')).toBe('/how-it-works?since=2');
  });

  it('also shows when an older version (1) was seen, and opens the playlist since version 1 (scenes 10 to 21)', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 1);
    await mount(1);
    expect(chip()).not.toBeNull();
    expect(chip()!.querySelector('a')!.getAttribute('href')).toBe('/how-it-works?since=1');
  });

  it('with no note at all (past the first run before the note existed) it opens the playlist since version 1 too', async () => {
    await mount(1);
    expect(chip()!.querySelector('a')!.getAttribute('href')).toBe('/how-it-works?since=1');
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
    await kvSet(SEEN_STORY_VERSION_KEY, V_PLAIN);
    await mount(2);
    expect(chip()).toBeNull();
  });

  it('tapping it opens the What’s new playlist since version 3 and marks this version seen', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 3);
    await mount(2);
    await act(async () => chip()!.querySelector<HTMLAnchorElement>('a')!.click());
    await settle();
    expect(host!.querySelector('[data-testid="where"]')!.textContent).toBe('/how-it-works?since=3');
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(V_PLAIN);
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
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(V_PLAIN);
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

describe('the chip and the Team cases switch (scene 22, story version 5) and the What’s new playlist', () => {
  it('with the switch OFF nobody ever gets a chip for version 5: version 4 is the newest, even for a dentist who saw version 3 the playlist is since 3', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 4);
    await mount(2);
    expect(chip()).toBeNull();
    act(() => root!.unmount());
    host!.remove();
    await kvSet(SEEN_STORY_VERSION_KEY, 3);
    await mount(2);
    expect(chip()!.querySelector('a')!.getAttribute('href')).toBe('/how-it-works?since=3');
  });

  it('with the switch ON a dentist who saw version 4 gets the chip, and it opens the playlist since version 4 (scene 22 only)', async () => {
    setTeams(true, true);
    await kvSet(SEEN_STORY_VERSION_KEY, 4);
    await mount(2);
    expect(chip()).not.toBeNull();
    expect(chip()!.querySelector('a')!.getAttribute('href')).toBe('/how-it-works?since=4');
  });

  it('with the switch ON, a dentist who saw an older version still gets everything they have not seen (since version 3)', async () => {
    setTeams(true, true);
    await kvSet(SEEN_STORY_VERSION_KEY, 3);
    await mount(2);
    expect(chip()!.querySelector('a')!.getAttribute('href')).toBe('/how-it-works?since=3');
  });

  it('the switch counts only when the licence card AND the public config both say on', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 4);
    for (const [licence, config] of [[true, false], [false, true], [false, false]] as const) {
      setTeams(licence, config);
      await mount(2);
      expect(chip(), `licence ${licence} config ${config}`).toBeNull();
      act(() => root!.unmount());
      host!.remove();
    }
  });

  it('tapping it marks version 5 as seen, and it does not come back', async () => {
    setTeams(true, true);
    await kvSet(SEEN_STORY_VERSION_KEY, 4);
    await mount(2);
    await act(async () => chip()!.querySelector<HTMLAnchorElement>('a')!.click());
    await settle();
    expect(host!.querySelector('[data-testid="where"]')!.textContent).toBe('/how-it-works?since=4');
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(STORY_VERSION);
    expect(STORY_VERSION).toBe(5);
    expect(chip()).toBeNull();
  });

  it('a dentist who saw version 5 and later has the switch turned OFF gets no chip and keeps the note (clamped, nothing broken)', async () => {
    setTeams(true, true);
    await kvSet(SEEN_STORY_VERSION_KEY, 5);
    setTeams(false, true);
    await mount(2);
    expect(chip()).toBeNull();
    await markWhatsNewSeen();
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(5);
  });

  it('finishing the story with the switch OFF notes version 4 only, so turning it on later gives the chip for the playlist since version 4', async () => {
    useSettings.setState({ onboarded: false });
    markStoryWatched();
    await settle();
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(4);
    useSettings.setState({ onboarded: true });
    setTeams(true, true);
    await mount(2);
    expect(chip()!.querySelector('a')!.getAttribute('href')).toBe('/how-it-works?since=4');
  });

  it('finishing the story with the switch ON notes version 5', async () => {
    setTeams(true, true);
    useSettings.setState({ onboarded: false });
    markStoryWatched();
    await settle();
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(5);
  });

  it('reads in Arabic with the switch ON, right to left, pointing at the playlist since version 4', async () => {
    setTeams(true, true);
    await kvSet(SEEN_STORY_VERSION_KEY, 4);
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await mount(2);
    expect(chip()!.querySelector('a')!.textContent).toBe('اطّلع على الجديد');
    expect(chip()!.querySelector('a')!.getAttribute('href')).toBe('/how-it-works?since=4');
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
    expect(host.querySelector('[data-testid="where"]')!.textContent).toBe('/how-it-works?part=1');
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(V_PLAIN);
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
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(V_PLAIN);

    await kvSet(SEEN_STORY_VERSION_KEY, 7);
    await markWhatsNewSeen();
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(7);

    await kvSet(SEEN_STORY_VERSION_KEY, 0);
    useSession.setState({ status: 'signedOut', user: null });
    await markWhatsNewSeen();
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(0);
  });
});
