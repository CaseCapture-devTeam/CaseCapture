import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { $, $$, browseTo, chooseBySearch, click, setupDom, typeInto } from '@/features/specialties/widgets/ui.testkit';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async (_o?: unknown) => true) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));

import SharedCaseView from '../SharedCaseView';
import { makeEntry, mergeJournals, teamView } from '../journal';
import type { World } from '../teamHarness';
import { ME, flush, harness, plugSampleStore, resetTeamTest, setLanguage, setTeams, wrapStore } from '../testKit';
import { sharedWorld } from '../uiWorld';
import { TeamChartError } from '../store';
import { CHART_LIMITS } from '../charts/types';
import { setTeamStore } from '../useTeam';
import { useSession } from '@/features/auth/session';
import type { ChartEditDraft } from '../charts/types';

/** A colleague the lead allowed edits the two tooth charts (the findings chart in Diagnose, the planned treatment in Plan): the editor's pop-up, one batch per pop-up session, "waiting for the lead" marks. */

const h = harness();
let w: World | null = null;
type Shared = Awaited<ReturnType<typeof sharedWorld>>;

const page = (
  <Routes>
    <Route path="/cases/shared/:id" element={<SharedCaseView />} />
    <Route path="/cases/shared" element={<div>list</div>} />
  </Routes>
);
const setMedia = (match: (q: string) => boolean) => {
  window.matchMedia = ((q: string) => ({ matches: match(q), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
};
/** A mouse screen (1024 px and wider): the pop-up is a popover. A touch / tablet screen: it is a bottom sheet. */
const wide = (q: string) => q.includes('min-width');
const narrow = () => false;

async function until(ok: () => boolean, ms = 6000): Promise<void> {
  for (let waited = 0; waited < ms && !ok(); waited += 100) await flush(100);
}
const emptyCharts = (c: CaseRecord) => {
  c.widgets = {};
};
/** The chart is in a fold that is closed on a phone and a tablet (open from a PC-wide screen): a colleague opens it first. */
const openChartFold = async () => {
  for (const f of h.all('[data-testid^="chart-fold-"][data-open="false"]')) await h.click(f.querySelector('button[aria-expanded]'));
};
const open = async (world: Shared, tab = 'diagnose') => {
  w = world.w;
  // The test server's clock runs ahead of the real one: what the page writes now must come after the colleague joined.
  vi.useFakeTimers({ toFake: ['Date'], now: world.w.server.clock + 5000 });
  await h.mount(page, `/cases/shared/${world.teamCaseId}?tab=${tab}`);
  await flush(50);
  await openChartFold();
  await until(() => !!$('[data-testid="tooth-charts"]'));
};
const member = (over: Parameters<typeof sharedWorld>[0] = {}) => sharedWorld({ as: 'member', role: 'contributor', stageIds: ['p:1'], charts: true, prepare: emptyCharts, ...over });

/** Opens another tab of the page (the pop-up of the chart on the tab being left is closed first). */
const goTab = async (name: string) => {
  await h.click(h.q('[data-testid="team-tab-' + name + '"]'));
  await flush(50);
  await openChartFold();
  await until(() => !!$('[data-testid="tooth-charts"]'));
};
const chart = (side: 'findings' | 'plan') => $(`[data-testid="chart-${side}"]`)!;
const tooth = (side: 'findings' | 'plan', fdi: string) => $<SVGGElement>(`[data-fdi="${fdi}"]`, chart(side))!;
const panel = () => $('[data-chart-panel]')!;
const done = () => click($('[data-popup-done]'));
/** What the colleague's device sent, as the team reads it. */
async function batches(world: Shared) {
  const c = await world.w.as(world.col, () => world.col.store.open(world.teamCaseId));
  return teamView(c.body, c.specialty, c.members, mergeJournals(c.journals), world.col.userId).chartBatches;
}
const sentCount = (world: Shared) => world.w.server.peek(world.teamCaseId)!.entries.filter((e) => e.kind === 'chart').length;
const strip = (b: { ops: ChartEditDraft['ops'] }) => b.ops.map((o) => `${o.fdi}:${o.id}:${o.on ? 'on' : 'off'}`);

beforeAll(() => {
  setupDom();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  mocks.toast.mockReset();
  setMedia(wide);
  useSession.setState({ online: true });
});
afterEach(async () => {
  vi.useRealTimers();
  await h.unmount();
  setTeamStore(null);
  await w?.cleanup();
  w = null;
  setMedia(narrow);
  await setLanguage('en');
});

describe('a colleague with the permission: the findings chart', () => {
  it('opens the editor\'s pop-up on a tooth, sends ONE batch when it closes, and then shows the choice as waiting for the lead', async () => {
    const world = await member();
    await open(world);
    expect($('[data-testid="charts-intro"]')!.textContent).toContain('waiting for the lead');
    // the tour points at the charts only for a colleague who may edit them
    expect($('[data-tour="charts"]')).not.toBeNull();
    click(tooth('findings', '16'));
    await flush(50);
    expect($('[data-tooth-popup]')).not.toBeNull();
    expect(panel()).not.toBeNull();
    chooseBySearch(panel(), 'Caries', 'caries');
    await flush(50);
    // still open: nothing sent yet, but the chart already shows it
    expect(sentCount(world)).toBe(0);
    expect(tooth('findings', '16').getAttribute('aria-label')).toContain('caries');
    done();
    await flush(400);
    expect(sentCount(world)).toBe(1);
    const sent = await batches(world);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ side: 'findings', state: 'waiting', by: { userId: world.col.userId } });
    expect(strip(sent[0]!)).toEqual(['16:caries:on']);
    // waiting marks: a clock on the tooth, its spoken name, the pill in the list, the line under the chart
    expect($('[data-tooth-badge="waiting"]', chart('findings'))).not.toBeNull();
    expect(tooth('findings', '16').getAttribute('aria-label')).toContain('waiting for the lead');
    expect($('[data-summary-waiting]', chart('findings'))!.textContent).toContain('Waiting for the lead');
    expect($('[data-summary-waiting]', chart('findings'))!.textContent).toContain('Dr. Colleague');
    expect($('[data-testid="waiting-findings"]')!.textContent).toContain('Caries');
  });

  it('sends nothing for a session in which nothing changed, and nothing for a tap that was taken back', async () => {
    const world = await member();
    await open(world);
    click(tooth('findings', '16'));
    await flush(50);
    done();
    await flush(300);
    expect(sentCount(world)).toBe(0);
    click(tooth('findings', '16'));
    await flush(50);
    chooseBySearch(panel(), 'Caries', 'caries');
    await flush(30);
    click($('[data-option="caries"][aria-pressed="true"]', panel()) ?? $('[data-option="caries"]', panel()));
    await flush(30);
    done();
    await flush(300);
    expect(sentCount(world)).toBe(0);
    expect($('[data-tooth-badge="waiting"]')).toBeNull();
  });
});

/** The lead's real charts: a missing tooth 36 and an implant planned there. */
const withChart = (c: CaseRecord) => {
  c.widgets = {
    teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '36': { status: ['missing'] } } },
    teethPlan: { formatVersion: 1, teeth: { '36': { plan: ['implant'] } } },
  };
};
const held = (id: string) => $(`[data-held-chip="${id}"]`, panel());
const optionIn = (id: string) => $(`[data-option="${id}"]`, panel()) as HTMLElement;

describe('a session of several taps is ONE batch', () => {
  it("sets two options on a tooth, walks to the next tooth, takes one of the lead's findings off: one batch with every set and clear, in order", async () => {
    const world = await member({ prepare: withChart });
    await open(world);
    click(tooth('findings', '16'));
    await flush(50);
    chooseBySearch(panel(), 'Caries', 'caries');
    await flush(30);
    chooseBySearch(panel(), 'Root canal', 'rct');
    await flush(30);
    click($('[data-walk="next"]'));
    await flush(30);
    chooseBySearch(panel(), 'Caries', 'caries');
    await flush(30);
    // the lead's own finding on 36: a tap on it in "on this tooth" takes it off
    click(tooth('findings', '36'));
    await flush(30);
    click(held('missing'));
    await flush(30);
    expect(sentCount(world)).toBe(0);
    done();
    await flush(400);
    expect(sentCount(world)).toBe(1);
    const [batch] = await batches(world);
    expect(strip(batch!)).toEqual(['36:missing:off', '16:caries:on', '16:rct:on', '15:caries:on']);
  });

  it('a note under "Other" travels in the same batch', async () => {
    const world = await member();
    await open(world);
    click(tooth('findings', '46'));
    await flush(50);
    chooseBySearch(panel(), 'Other', 'other');
    await flush(50);
    typeInto($('[data-tooth-note]', panel()) as HTMLInputElement, 'Odd shadow');
    await flush(30);
    done();
    await flush(400);
    const [batch] = await batches(world);
    expect(strip(batch!)).toEqual(['46:other:on']);
    expect(batch!.note).toEqual([{ fdi: '46', text: 'Odd shadow' }]);
  });

  it("the plan chart: the planned treatment is sent with the colleague's stage and one step, and the pop-up says where the steps will go", async () => {
    const world = await member();
    await open(world, 'plan');
    click(tooth('plan', '16'));
    await flush(50);
    expect($('[data-popup-footnote]')!.textContent).toMatch(/^Its steps will go to your stage: .+/);
    chooseBySearch(panel(), 'Crown', 'crown');
    await flush(30);
    done();
    await flush(400);
    const [batch] = await batches(world);
    expect(batch).toMatchObject({ side: 'plan', stageId: 'p:1', steps: [{ optionId: 'crown', text: 'Crown', teeth: ['16'] }] });
    expect($('[data-tooth-badge="waiting"]', chart('plan'))).not.toBeNull();
    expect($('[data-summary-waiting]', chart('plan'))).not.toBeNull();
  });

  it('a colleague who owns no stage sends no stage and no steps, and the pop-up says the lead will place them', async () => {
    const world = await member({ stageIds: [] });
    await open(world, 'plan');
    click(tooth('plan', '16'));
    await flush(50);
    expect($('[data-popup-footnote]')!.textContent).toBe('The lead will place its steps');
    chooseBySearch(panel(), 'Crown', 'crown');
    await flush(30);
    done();
    await flush(400);
    const [batch] = await batches(world);
    expect(batch).toMatchObject({ side: 'plan', ops: [{ fdi: '16', id: 'crown', on: true }] });
    expect(batch).not.toHaveProperty('stageId');
    expect(batch).not.toHaveProperty('steps');
  });

  it('a colleague who owns several stages has the pop-up say it goes to the matching one; the stage is one of his', async () => {
    const world = await member({ stageIds: ['p:0', 'p:1', 'p:2'] });
    await open(world, 'plan');
    click(tooth('plan', '16'));
    await flush(50);
    expect($('[data-popup-footnote]')!.textContent).toBe('Its steps will go to the matching one of your stages');
    chooseBySearch(panel(), 'Root canal', 'rct');
    await flush(30);
    done();
    await flush(400);
    const [batch] = await batches(world);
    expect(['p:0', 'p:1', 'p:2']).toContain(batch!.stageId);
    expect(batch!.steps).toHaveLength(1);
  });

  it('closing with Escape ends the session too', async () => {
    const world = await member();
    await open(world);
    click(tooth('findings', '16'));
    await flush(50);
    chooseBySearch(panel(), 'Caries', 'caries');
    await flush(30);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flush(400);
    expect(sentCount(world)).toBe(1);
  });

  it('leaving the Diagnose tab with the pop-up open sends what was chosen', async () => {
    const world = await member();
    await open(world);
    click(tooth('findings', '16'));
    await flush(50);
    chooseBySearch(panel(), 'Caries', 'caries');
    await flush(30);
    await h.click(h.q('[data-testid="team-tab-track"]'));
    await flush(400);
    expect(sentCount(world)).toBe(1);
  });
});

describe("taking one's own waiting addition back", () => {
  it('tapping it off in the pop-up sends a clearing batch; the batches cancel out and the tooth carries no mark', async () => {
    const world = await member();
    await open(world);
    click(tooth('findings', '16'));
    await flush(50);
    chooseBySearch(panel(), 'Caries', 'caries');
    await flush(30);
    done();
    await flush(400);
    expect($('[data-tooth-badge="waiting"]', chart('findings'))).not.toBeNull();
    // the batches are told apart by the time they were written: the second one comes later (the test's clock is frozen)
    vi.setSystemTime(Date.now() + 5000);
    click(tooth('findings', '16'));
    await flush(50);
    click(held('caries'));
    await flush(30);
    done();
    await flush(400);
    expect(sentCount(world)).toBe(2);
    const all = await batches(world);
    expect(all.map(strip)).toEqual([['16:caries:on'], ['16:caries:off']]);
    expect($('[data-tooth-badge="waiting"]', chart('findings'))).toBeNull();
    expect(tooth('findings', '16').getAttribute('aria-label')).not.toContain('caries');
  });
});

describe('after the lead answers', () => {
  it('an approved addition keeps its place in the chart but loses its waiting mark, even before the shared copy has caught up', async () => {
    const world = await member();
    await world.w.as(world.col, () => world.col.store.writeChartEdit(world.teamCaseId, { side: 'findings', ops: [{ fdi: '16', id: 'caries', on: true }] }));
    const asked = await world.w.as(world.col, () => world.col.store.open(world.teamCaseId));
    const chartId = teamView(asked.body, asked.specialty, asked.members, mergeJournals(asked.journals), world.col.userId).chartBatches[0]!.chartId;
    // the lead's decision entry has arrived, the shared copy of the case (which would carry `_decided`) has not
    const answer = makeEntry({ userId: world.lead.userId, name: world.lead.name }, { type: 'proposal_decision', proposalId: chartId, decision: 'accepted' }, world.w.server.clock + 3000);
    setTeamStore(wrapStore(world.col.store, { open: async (id) => ({ ...(await world.col.store.open(id)), journals: [...(await world.col.store.open(id)).journals, [answer]] }) }));
    await open(world);
    expect(tooth('findings', '16').getAttribute('aria-label')).toContain('caries');
    expect(tooth('findings', '16').getAttribute('aria-label')).not.toContain('waiting');
    expect($('[data-tooth-badge="waiting"]')).toBeNull();
    expect($('[data-summary-waiting]')).toBeNull();
    expect($('[data-testid="waiting-findings"]')).toBeNull();
  });

  it('a refused addition is gone from the chart', async () => {
    const world = await member();
    await world.w.as(world.col, () => world.col.store.writeChartEdit(world.teamCaseId, { side: 'findings', ops: [{ fdi: '16', id: 'caries', on: true }] }));
    const asked = await world.w.as(world.col, () => world.col.store.open(world.teamCaseId));
    const chartId = teamView(asked.body, asked.specialty, asked.members, mergeJournals(asked.journals), world.col.userId).chartBatches[0]!.chartId;
    const answer = makeEntry({ userId: world.lead.userId, name: world.lead.name }, { type: 'proposal_decision', proposalId: chartId, decision: 'declined', note: 'Not yet' }, world.w.server.clock + 3000);
    setTeamStore(wrapStore(world.col.store, { open: async (id) => ({ ...(await world.col.store.open(id)), journals: [...(await world.col.store.open(id)).journals, [answer]] }) }));
    await open(world);
    expect(tooth('findings', '16').getAttribute('aria-label')).not.toContain('caries');
    expect($('[data-tooth-badge="waiting"]')).toBeNull();
  });
});

describe('who gets the editable charts', () => {
  it('a viewer and a contributor without the permission keep the read-only view', async () => {
    for (const opts of [{ role: 'viewer' as const, stageIds: [] as string[] }, { charts: false }]) {
      const world = await member({ ...opts, prepare: withChart });
      await open(world);
      expect($('[data-testid="tooth-charts"]')).not.toBeNull();
      expect($('[data-editable]')).toBeNull();
      expect($('[data-tour="charts"]')).toBeNull();
      expect($$('[data-fdi]').filter((g) => g.getAttribute('role') === 'button')).toHaveLength(0);
      expect($('[data-testid="charts-intro"]')).toBeNull();
      await h.unmount();
      await world.w.cleanup();
      w = null;
      setTeamStore(null);
    }
  });

  it("the lead sees the colleague's waiting additions on the Diagnose tab (marked, with who added them), not an editable chart", async () => {
    const world = await sharedWorld({ role: 'contributor', stageIds: ['p:1'], charts: true, prepare: emptyCharts });
    await world.w.as(world.col, () => world.col.store.writeChartEdit(world.teamCaseId, { side: 'findings', ops: [{ fdi: '16', id: 'caries', on: true }] }));
    await open(world);
    expect($('[data-editable]')).toBeNull();
    expect($('[data-tooth-badge="waiting"]')).not.toBeNull();
    expect($('[data-summary-waiting]')!.textContent).toContain('Waiting for your approval');
    expect($('[data-testid="waiting-findings"]')!.textContent).toContain('Dr. Colleague');
  });

  it('the sample case stays read-only even for a contributor with the permission', async () => {
    setTeams(true);
    plugSampleStore((c) => ({ ...c, members: c.members.map((m) => (m.userId === ME.userId ? { ...m, role: 'contributor' as const, charts: true, stageIds: [] } : m)) }));
    await h.mount(page, '/cases/shared/sample-1?tab=records');
    await flush(600);
    expect($('[data-editable]')).toBeNull();
    resetTeamTest();
  });
});

describe('limits and refusals, in plain words', () => {
  it('shows the offline hint under the charts', async () => {
    const world = await member();
    await open(world);
    expect($('[data-testid="charts-offline"]')).toBeNull();
    useSession.setState({ online: false });
    await flush(100);
    expect($('[data-testid="charts-offline"]')!.textContent).toBe('You are offline. Your additions will be sent when you are online.');
  });

  it('turns the charts read-only, with a plain line, while the lead has as many additions to answer as the case may hold', async () => {
    const world = await member();
    const teethList = ['11', '12', '13', '14', '15', '16', '17', '18', '21', '22', '23', '24', '25', '26', '27', '28', '31', '32', '33', '34', '35'];
    for (const fdi of teethList.slice(0, CHART_LIMITS.waiting)) await world.w.as(world.col, () => world.col.store.writeChartEdit(world.teamCaseId, { side: 'findings', ops: [{ fdi, id: 'caries', on: true }] }));
    await open(world);
    expect($('[data-editable]')).toBeNull();
    expect($('[data-testid="charts-full"]')!.textContent).toBe('The lead has 20 additions waiting for an answer. You can add more once some are answered.');
  });

  it('says why a batch was refused (no permission, too big) instead of a general error, and takes the choice back', async () => {
    for (const why of ['not_allowed', 'too_big'] as const) {
      const world = await member();
      setTeamStore(wrapStore(world.col.store, { append: async () => Promise.reject(new TeamChartError(why)) }));
      await open(world);
      click(tooth('findings', '16'));
      await flush(50);
      chooseBySearch(panel(), 'Caries', 'caries');
      done();
      await flush(400);
      expect(mocks.toast).toHaveBeenLastCalledWith(why === 'not_allowed' ? 'The lead has not allowed you to edit the tooth charts of this case.' : 'That is too much for one go. Choose fewer teeth at a time.', { tone: 'error' });
      expect($('[data-tooth-badge="waiting"]')).toBeNull();
      expect(tooth('findings', '16').getAttribute('aria-label')).not.toContain('caries');
      await h.unmount();
      await world.w.cleanup();
      w = null;
      setTeamStore(null);
    }
  });
});

describe('nothing the colleague taps moves', () => {
  const tapAndCompare = async (side: 'findings' | 'plan', ids: string[]) => {
    click(tooth(side, '16'));
    await flush(50);
    // the plan chart's first screen has no chips to start with: browse to the group of the treatment, and open the kinds of the crown
    if (side === 'plan') {
      browseTo(panel(), 'plan', 'crown');
      click(optionIn('crown'));
      await flush(30);
    }
    const before = $$('[data-option]', panel());
    const rowsBefore = $$('[data-tooth-story] > *', panel()).length;
    expect(before.length).toBeGreaterThan(2);
    for (const id of ids) {
      const chip = optionIn(id);
      const at = $$('[data-option]', panel()).indexOf(chip);
      expect(at).toBeGreaterThanOrEqual(0);
      click(chip);
      await flush(30);
      // the tapped chip is the same element at the same place, and the story box kept its rows
      expect($$('[data-option]', panel())[at]).toBe(chip);
      expect(chip.getAttribute('aria-pressed')).toBe('true');
      expect($$('[data-tooth-story] > *', panel()).length).toBe(rowsBefore);
      click(chip);
      await flush(30);
      expect($$('[data-option]', panel())[at]).toBe(chip);
      expect(chip.getAttribute('aria-pressed')).toBe('false');
    }
    expect($$('[data-option]', panel()).slice(0, before.length)).toEqual(before);
  };

  it('in the popover (1024 px and wider), on both charts (one per chapter)', async () => {
    const world = await member();
    await open(world);
    expect($('[data-tooth-popup]')).toBeNull();
    await tapAndCompare('findings', ['caries']);
    expect($('[data-tooth-popup]')).not.toBeNull();
    done();
    await flush(200);
    await goTab('plan');
    await tapAndCompare('plan', ['crown.zirconia']);
    expect($('[data-tooth-popup]')).not.toBeNull();
    done();
    await flush(200);
    expect(sentCount(world)).toBe(0);
  });

  it('in the bottom sheet (tablet and phone), on both charts', async () => {
    setMedia(narrow);
    const world = await member();
    await open(world);
    await tapAndCompare('findings', ['caries']);
    expect($('[data-tooth-sheet]')).not.toBeNull();
    done();
    await flush(300);
    await goTab('plan');
    await tapAndCompare('plan', ['crown.zirconia']);
    expect($('[data-tooth-sheet]')).not.toBeNull();
    done();
    await flush(300);
    expect(sentCount(world)).toBe(0);
  });

  it('the footer line of the pop-up never changes while choosing', async () => {
    const world = await member({ stageIds: ['p:0', 'p:1'] });
    await open(world, 'plan');
    click(tooth('plan', '16'));
    await flush(50);
    const line = $('[data-popup-footnote]')!.textContent;
    chooseBySearch(panel(), 'Crown', 'crown');
    await flush(30);
    chooseBySearch(panel(), 'Root canal', 'rct');
    await flush(30);
    expect($('[data-popup-footnote]')!.textContent).toBe(line);
  });
});

describe('Arabic', () => {
  it('speaks Arabic: the intro, the waiting mark on the tooth and the pill', async () => {
    await setLanguage('ar');
    const world = await member();
    await open(world);
    expect($('[data-testid="charts-intro"]')!.textContent).toContain('بانتظار القائد');
    click(tooth('findings', '16'));
    await flush(50);
    click($$('[data-option]', panel())[0]!);
    await flush(30);
    done();
    await flush(400);
    expect(tooth('findings', '16').getAttribute('aria-label')).toContain('بانتظار القائد');
    expect($('[data-summary-waiting]')!.textContent).toContain('بانتظار القائد');
  });
});
