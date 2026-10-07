import { act } from 'react';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SharedCaseSummary } from './store';
import { openUserDb } from '@/storage/db';
import { makeEntry } from './journal';
import type { World } from './teamHarness';
import { sharedWorld } from './uiWorld';
import { flush, harness, plugSampleStore, resetTeamTest, setLanguage, setTeams, wrapStore } from './testKit';
import { setTeamStore } from './useTeam';
import SharedWithMe from './SharedWithMe';

const h = harness();
let w: World | null = null;
const page = (
  <Routes>
    <Route path="/cases/shared" element={<SharedWithMe />} />
    <Route path="/cases/shared/:id" element={<div>case page</div>} />
    <Route path="/cases" element={<div>cases page</div>} />
  </Routes>
);

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  setTeams(true);
  plugSampleStore();
});
afterEach(async () => {
  await h.unmount();
  resetTeamTest();
  await w?.cleanup();
  w = null;
  await setLanguage('en');
});

describe('Shared with me', () => {
  it('shows the tabs, the preview note and a card per shared case', async () => {
    await h.mount(page, '/cases/shared');
    expect(h.body()).toContain('This is a preview of team cases with sample data.');
    expect(h.all('nav a').map((a) => a.textContent)).toEqual(['Cases', 'My templates', 'Shared with me']);
    expect(h.q('nav a[aria-current="page"]')!.textContent).toBe('Shared with me');
    expect(h.all('[data-shared-case]').map((c) => c.getAttribute('data-shared-case'))).toEqual(['sample-1', 'sample-2']);
  });

  it('a card says who leads, what the viewer may do, the specialty, the progress and what is waiting', async () => {
    await h.mount(page, '/cases/shared');
    const first = h.q('[data-shared-case="sample-1"]')!;
    const text = first.textContent ?? '';
    expect(text).toContain('Sample case (demo): root canal');
    expect(text).toContain('Sample');
    expect(text).toContain('Led by Dr. Sara Adel');
    expect(text).toContain('Can edit');
    expect(text).toContain('Endodontics');
    expect(text).toContain('3 comments · 1 proposal waiting');
    expect(text).toContain('Last activity: 1 d ago');
    const bar = first.querySelector('[role="progressbar"]')!;
    expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')]).toEqual(['5', '12']);
    const second = h.q('[data-shared-case="sample-2"]')!.textContent ?? '';
    expect(second).toContain('You lead');
    expect(second).toContain('Led by you');
  });

  it('opens the case from the card', async () => {
    await h.mount(page, '/cases/shared');
    await h.click(h.btn('Sample case (demo): gum treatment'));
    expect(h.body()).toContain('case page');
  });

  it('has a loading state, then an error state with a retry', async () => {
    let fail = true;
    setTeamStore(wrapStore(plugSampleStore().store, { listShared: () => (fail ? Promise.reject(new Error('x')) : Promise.resolve([] as SharedCaseSummary[])) }));
    await h.mount(page, '/cases/shared');
    expect(h.body()).toContain('The shared cases could not be loaded.');
    fail = false;
    await h.click(h.btn('Try again'));
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(h.body()).toContain('Nothing shared yet');
  });

  it('shows the loading state while the list is on its way', async () => {
    setTeamStore(wrapStore(plugSampleStore().store, { listShared: () => new Promise(() => undefined) }));
    await h.mount(page, '/cases/shared');
    expect(h.q('[role="status"][aria-busy="true"]')).not.toBeNull();
  });

  it('has an empty state', async () => {
    setTeamStore(wrapStore(plugSampleStore().store, { listShared: async () => [] }));
    await h.mount(page, '/cases/shared');
    expect(h.body()).toContain('Nothing shared yet');
    expect(h.body()).toContain('When a colleague invites you to follow a case with a link, it appears here.');
  });

  it('reads in Arabic, right to left, with Arabic titles and the sample badge', async () => {
    await setLanguage('ar');
    await h.mount(page, '/cases/shared');
    expect(document.documentElement.dir).toBe('rtl');
    const text = h.q('[data-shared-case="sample-1"]')!.textContent ?? '';
    expect(text).toContain('حالة تجريبية: علاج جذور');
    expect(text).toContain('تجريبي');
    expect(text).toContain('بقيادة Dr. Sara Adel');
    expect(text).toContain('يمكنه التعديل');
    expect(h.body()).toContain('هذه معاينة لحالات الفريق ببيانات تجريبية.');
    expect(h.all('nav a').map((a) => a.textContent)).toContain('مشاركة معي');
  });

  it('the cards use logical edges only (nothing pinned to the left or right)', async () => {
    await h.mount(page, '/cases/shared');
    const html = h.q('[data-shared-case="sample-1"]')!.outerHTML;
    expect(html).not.toMatch(/\b(ml|mr|pl|pr|left|right)-\d/);
  });
});

describe('Shared with me: real cases', () => {
  it('shows a real card (no sample wording), the unread count, and what is waiting', async () => {
    const world = await sharedWorld({ as: 'member', role: 'contributor', stageIds: ['p:1'] });
    w = world.w;
    await world.w.as(world.lead, async () => {
      await world.lead.store.append(world.teamCaseId, makeEntry({ userId: world.lead.userId, name: world.lead.name }, { type: 'comment', stageId: 'p:0', text: 'hello' }));
    });
    await openUserDb(world.col.dbId);
    await h.mount(page, '/cases/shared');
    await flush(300);
    expect(h.q('[data-team-preview]')).toBeNull();
    const card = h.q(`[data-shared-case="${world.teamCaseId}"]`)!;
    expect(card.textContent).toContain('Led by Dr. Lead');
    expect(card.textContent).toContain('Can edit');
    expect(card.textContent).toContain('Endodontics');
    expect(card.textContent).toContain('1 new');
    expect(card.textContent).toContain('1 comment');
    expect(card.textContent).not.toMatch(/sample|demo/i);
    expect(card.querySelector('a')!.getAttribute('href')).toBe(`/cases/shared/${world.teamCaseId}`);
  });

  it('says when the case ends, once the end is within 30 days', async () => {
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    const dto = world.w.server.peek(world.teamCaseId)!.case;
    world.w.server.clock = Date.now();
    dto.activeAt = world.w.server.clock - 160 * 86_400_000;
    await openUserDb(world.col.dbId);
    await h.mount(page, '/cases/shared');
    await flush(300);
    expect(h.q(`[data-shared-case="${world.teamCaseId}"] [data-ends]`)!.textContent).toMatch(/^Ends /);
  });

  it('shows a LOCKED card for a case this device has no key for, with how to unlock it, and it is not a link', async () => {
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    await openUserDb(world.col.dbId);
    const { dropAllTeam } = await import('./cache');
    await dropAllTeam();
    await h.mount(page, '/cases/shared');
    await flush(300);
    const card = h.q(`[data-shared-case="${world.teamCaseId}"]`)!;
    expect(card.hasAttribute('data-locked')).toBe(true);
    expect(card.textContent).toContain('A case from Dr. Lead');
    expect(card.textContent).toContain('Open your invite link on this device to unlock this case.');
    expect(card.textContent).toContain('Locked on this device');
    expect(card.querySelector('a')).toBeNull();
  });

  it('a case the colleague was removed from disappears from the list', async () => {
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    await world.w.as(world.lead, () => world.lead.store.revoke(world.c.id, world.col.userId));
    await openUserDb(world.col.dbId);
    await h.mount(page, '/cases/shared');
    await flush(300);
    expect(h.all('[data-shared-case]')).toHaveLength(0);
    expect(h.body()).toContain('Nothing shared yet');
    expect(h.body()).toContain('Cases you share with colleagues appear here too.');
  });

  it('reads in Arabic, right to left, with the locked card in Arabic too', async () => {
    await setLanguage('ar');
    const world = await sharedWorld({ as: 'member' });
    w = world.w;
    await openUserDb(world.col.dbId);
    const { dropAllTeam } = await import('./cache');
    await dropAllTeam();
    await h.mount(page, '/cases/shared');
    await flush(300);
    expect(h.q('[data-locked]')!.textContent).toContain('افتح رابط دعوتك على هذا الجهاز');
    expect(h.body()).not.toMatch(/\{\{|team\./);
  });
});

describe('with the team switch off', () => {
  it('there is no tab in the Cases tabs', async () => {
    const { CasesTabs } = await import('@/features/cases/CasesTabs');
    setTeams(false);
    await h.mount(<CasesTabs />, '/cases');
    expect(h.all('nav a').map((a) => a.textContent)).toEqual(['Cases', 'My templates']);
    expect(h.body()).not.toContain('Shared with me');
  });
  it('and with it on, the tab is there', async () => {
    const { CasesTabs } = await import('@/features/cases/CasesTabs');
    await h.mount(<CasesTabs />, '/cases');
    expect(h.all('nav a').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Cases', '/cases'],
      ['My templates', expect.any(String)],
      ['Shared with me', '/cases/shared'],
    ]);
  });
  it('the team routes go back to the case list and show nothing of the feature', async () => {
    const { TeamRoute } = await import('./TeamRoute');
    setTeams(false);
    await h.mount(
      <Routes>
        <Route path="/cases/shared" element={<TeamRoute><SharedWithMe /></TeamRoute>} />
        <Route path="/cases" element={<div>cases page</div>} />
      </Routes>,
      '/cases/shared',
    );
    expect(h.body()).toBe('cases page');
  });
});

