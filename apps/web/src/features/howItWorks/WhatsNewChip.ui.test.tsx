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

const track = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: track }));

import { WhatsNewChip } from './WhatsNewChip';
import { SEEN_STORY_VERSION_KEY, SEEN_TEAM_SCENES_KEY, STORY_VERSION } from './logic';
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
const openBtn = () => chip()!.querySelectorAll<HTMLButtonElement>('button')[0]!;
const closeBtn = () => chip()!.querySelectorAll<HTMLButtonElement>('button')[1]!;
const where = () => host!.querySelector('[data-testid="where"]')!.textContent;
const wait = (ms = 30) => act(async () => new Promise((r) => setTimeout(r, ms)));
/** The chip waits for the device notes to be read, so give the (fast, local) database a moment before judging "hidden". */
async function settle() {
  for (let i = 0; i < 6; i++) await wait();
}
/** Both notes say "everything seen" (for a dentist without Team cases), so each test opts into exactly what it wants new. */
async function seeEverything() {
  await kvSet(SEEN_STORY_VERSION_KEY, STORY_VERSION);
  await kvSet(SEEN_TEAM_SCENES_KEY, 1);
}
async function remount(caseCount: number | null) {
  act(() => root!.unmount());
  host!.remove();
  await mount(caseCount);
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
  it('shows for a dentist who is past the first run, has a case, and has unseen story scenes; it is a 44 px button with a named close button', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 3);
    await mount(2);
    expect(chip()).not.toBeNull();
    expect(openBtn().textContent).toBe('See what’s new');
    expect(openBtn().getAttribute('aria-haspopup')).toBeNull();
    expect(chip()!.querySelector('a')).toBeNull();
    expect(chip()!.className).toContain('h-11');
    expect(openBtn().className).toContain('h-full');
    expect(openBtn().querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(closeBtn().getAttribute('aria-label')).toBe('Dismiss');
    expect(closeBtn().className).toContain('size-11');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('is hidden when the story is seen, whatever an old list note on the device says (the list is gone)', async () => {
    await seeEverything();
    await kvSet('whatsNew.seenEntry', 'tooth-popup-steady');
    await mount(2);
    expect(chip()).toBeNull();
    await kvSet('whatsNew.seenEntry', 'an-id-that-does-not-exist');
    await remount(2);
    expect(chip()).toBeNull();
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
    await remount(null);
    expect(chip()).toBeNull();
  });

  it('with no note at all (past the first run before the notes existed) it shows, and a tap plays everything since version 1', async () => {
    await mount(1);
    expect(chip()).not.toBeNull();
    await act(async () => openBtn().click());
    await settle();
    expect(where()).toBe('/how-it-works?since=1');
  });

  it('a tap counts how_it_works_whats_new once, goes to the playlist of exactly what was added since the seen version, and marks the story seen', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 3);
    await mount(2);
    expect(track).not.toHaveBeenCalled();
    await act(async () => openBtn().click());
    await settle();
    expect(track.mock.calls).toEqual([['how_it_works_whats_new']]);
    expect(where()).toBe('/how-it-works?since=3');
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(STORY_VERSION);
  });

  it('the close button counts nothing, marks the story as seen, and the dentist stays on Home', async () => {
    await mount(2);
    await act(async () => closeBtn().click());
    await settle();
    expect(track).not.toHaveBeenCalled();
    expect(where()).toBe('/');
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(STORY_VERSION);
    expect(chip()).toBeNull();
    await remount(2);
    expect(chip()).toBeNull();
  });

  it('reads in Arabic, right to left', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await mount(2);
    expect(openBtn().textContent).toBe('اطّلع على الجديد');
    expect(closeBtn().getAttribute('aria-label')).toBe('إغلاق');
  });
});

describe('the chip and the Team cases switch (scenes 22 and 26)', () => {
  it('with the switch OFF a dentist who saw version 4 gets the chip for scenes 23 to 25 only, and never for the team scenes', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 4);
    await mount(2);
    expect(chip()).not.toBeNull();
    await act(async () => openBtn().click());
    await settle();
    expect(where()).toBe('/how-it-works?since=4');
  });

  it('with the switch ON a dentist who saw version 4 gets the chip, and it plays since version 4 (22, then 23 to 26)', async () => {
    setTeams(true, true);
    await kvSet(SEEN_STORY_VERSION_KEY, 4);
    await mount(2);
    expect(chip()).not.toBeNull();
    await act(async () => openBtn().click());
    await settle();
    expect(where()).toBe('/how-it-works?since=4');
  });

  it('with the switch ON a dentist who saw version 5 (the team scene) still gets the chip for what versions 6 and 7 added', async () => {
    setTeams(true, true);
    await kvSet(SEEN_STORY_VERSION_KEY, 5);
    await mount(2);
    expect(chip()).not.toBeNull();
    await act(async () => openBtn().click());
    await settle();
    expect(where()).toBe('/how-it-works?since=5');
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(10);
    expect(await kvGet<number>(SEEN_TEAM_SCENES_KEY, 0)).toBe(10);
  });

  it('a dentist who had seen version 6 completely (Team cases on or off) gets the chip for the five scenes of versions 7, 8, 9 and 10 and nothing more', async () => {
    // With Team cases off the second note is behind (the team scenes were never on offer); with it on, both notes were raised to 6.
    for (const { teams, team, address } of [
      { teams: false, team: 4, address: '/how-it-works?since=6&team=4' },
      { teams: true, team: 6, address: '/how-it-works?since=6&team=6' },
    ]) {
      setTeams(teams, teams);
      await kvSet(SEEN_STORY_VERSION_KEY, 6);
      await kvSet(SEEN_TEAM_SCENES_KEY, team);
      await mount(2);
      expect(chip(), `teams ${teams}`).not.toBeNull();
      await act(async () => openBtn().click());
      await settle();
      expect(where()).toBe(address);
      expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(10);
      // Offered once: it does not come back.
      await remount(2);
      expect(chip(), `teams ${teams} again`).toBeNull();
      act(() => root!.unmount());
      host!.remove();
    }
  });

  it('the switch counts only when the licence card AND the public config both say on', async () => {
    // Everything seen except the team scenes: only a switch that is really on can make the chip show.
    await kvSet(SEEN_STORY_VERSION_KEY, 10);
    await kvSet(SEEN_TEAM_SCENES_KEY, 4);
    for (const [licence, config] of [[true, false], [false, true], [false, false]] as const) {
      setTeams(licence, config);
      await mount(2);
      expect(chip(), `licence ${licence} config ${config}`).toBeNull();
      act(() => root!.unmount());
      host!.remove();
    }
    setTeams(true, true);
    await mount(2);
    expect(chip()).not.toBeNull();
  });

  it('finishing the story with the switch OFF notes version 10 and leaves the team scenes unseen: turning the switch on later offers them once (22 and 26)', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 4);
    useSettings.setState({ onboarded: false });
    markStoryWatched();
    await settle();
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(10);
    expect(await kvGet<number>(SEEN_TEAM_SCENES_KEY, 0)).toBe(4);
    useSettings.setState({ onboarded: true });
    // Switch still off: nothing new.
    await mount(2);
    expect(chip()).toBeNull();
    act(() => root!.unmount());
    host!.remove();
    // The owner switches Team cases on: the team scenes are offered, and only they.
    setTeams(true, true);
    await mount(2);
    expect(chip()).not.toBeNull();
    await act(async () => openBtn().click());
    await settle();
    expect(where()).toBe('/how-it-works?since=10&team=4');
    expect(await kvGet<number>(SEEN_TEAM_SCENES_KEY, 0)).toBe(10);
    // Offered once: it does not come back.
    await remount(2);
    expect(chip()).toBeNull();
  });

  it('finishing the story with the switch ON notes version 10 for both', async () => {
    setTeams(true, true);
    useSettings.setState({ onboarded: false });
    markStoryWatched();
    await settle();
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(10);
    expect(await kvGet<number>(SEEN_TEAM_SCENES_KEY, 0)).toBe(10);
  });

  it('a dentist who has seen everything with the switch ON and later has it turned OFF gets no chip and keeps the notes', async () => {
    setTeams(true, true);
    await kvSet(SEEN_STORY_VERSION_KEY, 10);
    await kvSet(SEEN_TEAM_SCENES_KEY, 10);
    setTeams(false, true);
    await mount(2);
    expect(chip()).toBeNull();
    await markWhatsNewSeen();
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(10);
    expect(await kvGet<number>(SEEN_TEAM_SCENES_KEY, 0)).toBe(10);
  });

  it('reads in Arabic with the switch ON, right to left', async () => {
    setTeams(true, true);
    await kvSet(SEEN_STORY_VERSION_KEY, 4);
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await mount(2);
    expect(openBtn().textContent).toBe('اطّلع على الجديد');
  });
});

describe('remembering what was seen', () => {
  function Home({ count }: { count: number | null }) {
    useFirstRunStory(count);
    return <WhatsNewChip caseCount={count} />;
  }

  it('the first-run story marks the story as seen, so a brand-new dentist never sees the chip', async () => {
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
    expect(where()).toBe('/how-it-works?part=1');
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
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(10);

    await kvSet(SEEN_STORY_VERSION_KEY, 10);
    await markWhatsNewSeen();
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(10);

    await kvSet(SEEN_STORY_VERSION_KEY, 0);
    await kvSet(SEEN_TEAM_SCENES_KEY, 0);
    useSession.setState({ status: 'signedOut', user: null });
    await markWhatsNewSeen();
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(0);
  });

  it('a damaged note counts as nothing seen', async () => {
    await kvSet(SEEN_STORY_VERSION_KEY, 'oops');
    await kvSet(SEEN_TEAM_SCENES_KEY, { no: 1 });
    await mount(2);
    expect(chip()).not.toBeNull();
    await markWhatsNewSeen();
    expect(await kvGet<number>(SEEN_STORY_VERSION_KEY, 0)).toBe(10);
    expect(await kvGet<number>(SEEN_TEAM_SCENES_KEY, 0)).toBe(1);
  });
});
