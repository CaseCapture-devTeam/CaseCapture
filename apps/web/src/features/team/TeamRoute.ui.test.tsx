import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { Route, Routes } from 'react-router-dom';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { flush, harness, resetTeamTest, setLanguage, setTeams } from './testKit';
import { TeamRoute } from './TeamRoute';

/** A bell or a phone notification opens `/cases/shared/:id` right after the app starts, before the owner's switches have arrived. */

const h = harness();
const mount = () =>
  h.mount(
    <Routes>
      <Route path="/cases/shared/:id" element={<TeamRoute><div>the shared case</div></TeamRoute>} />
      <Route path="/cases" element={<div>cases page</div>} />
    </Routes>,
    '/cases/shared/abc',
  );
const answer = (teams: boolean) => act(async () => useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams } } as never, loaded: true }));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => setLanguage('en'));
afterEach(async () => {
  await h.unmount();
  resetTeamTest();
  useAppConfig.setState({ config: null, loaded: false });
});

describe('the team route while the switches are still loading', () => {
  it('waits calmly: no redirect, a loading state, then the case once the answer says teams are on', async () => {
    setTeams(false, false); // nothing known yet: no config, not loaded
    useSession.setState({ licence: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: true } } as never }); // the licence card already says yes
    await mount();
    expect(h.body()).not.toContain('cases page');
    expect(h.q('[data-team-loading]')?.getAttribute('aria-busy')).toBe('true');
    await answer(true);
    await flush(20);
    expect(h.body()).toBe('the shared case');
  });

  it('goes back to the list only once the switches are known and teams are really off', async () => {
    setTeams(false, false);
    await mount();
    expect(h.body()).not.toContain('cases page');
    await answer(false);
    await flush(20);
    expect(h.body()).toBe('cases page');
  });

  it('an answer that could not be fetched (offline, nothing remembered) ends the wait with the old behaviour', async () => {
    setTeams(false, false);
    await mount();
    await act(async () => useAppConfig.setState({ loaded: true }));
    await flush(20);
    expect(h.body()).toBe('cases page');
  });

  it('with teams on from the start it shows the case at once', async () => {
    setTeams(true);
    await mount();
    expect(h.body()).toBe('the shared case');
  });
});
