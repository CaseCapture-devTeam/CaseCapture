import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, openUserDb } from '@/storage/db';
import { setupDom } from '@/features/specialties/widgets/ui.testkit';
import { parseToothChart } from '@/features/specialties/widgets/teeth/model';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import type { CaseRecord } from '@/domain/types';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async (_o?: unknown) => true) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));

import SharedCaseView from '../SharedCaseView';
import { mergeJournals, teamView } from '../journal';
import type { ChartEditDraft } from '../charts/types';
import type { World } from '../teamHarness';
import { flush, harness, setLanguage, wrapStore } from '../testKit';
import { sharedWorld, signInAs } from '../uiWorld';
import { setTeamStore } from '../useTeam';
import { ANSWERED_STAY_MS } from './ChartsWaiting';

/** The lead answers the tooth-chart additions colleagues made: one card per batch on the Overview, Approve and Refuse (with a reason), Approve all. */

const h = harness();
let w: World | null = null;
type Shared = Awaited<ReturnType<typeof sharedWorld>>;

const page = (
  <Routes>
    <Route path="/cases/shared/:id" element={<SharedCaseView />} />
    <Route path="/cases/shared" element={<div>list</div>} />
  </Routes>
);
async function until(ok: () => boolean, ms = 6000): Promise<void> {
  for (let waited = 0; waited < ms && !ok(); waited += 100) await flush(100);
}
const withChart = (c: CaseRecord) => {
  c.widgets = {
    teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '36': { status: ['missing'] } } },
  };
};
const world = async (over: Parameters<typeof sharedWorld>[0] = {}) => {
  const x = await sharedWorld({ role: 'contributor', stageIds: ['p:1'], charts: true, prepare: withChart, ...over });
  w = x.w;
  return x;
};
/** Be the lead again on this device (`as` leaves the other person's database open). */
const backToLead = (x: Shared) => openUserDb(x.lead.dbId);
const send = async (x: Shared, batch: ChartEditDraft) => {
  await x.w.as(x.col, () => x.col.store.writeChartEdit(x.teamCaseId, batch));
  await backToLead(x);
};
const planBatch: ChartEditDraft = { side: 'plan', ops: [{ fdi: '16', id: 'crown', on: true }, { fdi: '26', id: 'crown', on: true }], stageId: 'p:1', steps: [{ optionId: 'crown', text: 'Crown', teeth: ['16', '26'] }] };
const findingsBatch: ChartEditDraft = { side: 'findings', ops: [{ fdi: '36', id: 'missing', on: false }, { fdi: '46', id: 'other', on: true }], note: [{ fdi: '46', text: 'Odd shadow' }] };
const open = async (x: Shared, tab = '') => {
  vi.useFakeTimers({ toFake: ['Date'], now: x.w.server.clock + 5000 });
  await h.mount(page, `/cases/shared/${x.teamCaseId}${tab}`);
  await until(() => h.all('[data-chart-batch]').length > 0);
};
const cards = () => h.all('[data-chart-batch]');
const card = (i = 0) => cards()[i]!;
const realCase = async (x: Shared): Promise<CaseRecord> => {
  await backToLead(x);
  return (await db.cases.get(x.c.id))!;
};
const sentDecisions = (x: Shared) => x.w.server.peek(x.teamCaseId)!.entries.filter((e) => e.kind === 'decision').length;
const viewAs = async (x: Shared, who: 'lead' | 'col') => {
  const p = who === 'lead' ? x.lead : x.col;
  const c = await x.w.as(p, () => p.store.open(x.teamCaseId));
  await backToLead(x);
  return teamView(c.body, c.specialty, c.members, mergeJournals(c.journals), p.userId);
};

beforeAll(() => {
  setupDom();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  mocks.toast.mockReset();
  mocks.confirm.mockReset();
  mocks.confirm.mockImplementation(async () => true);
});
afterEach(async () => {
  vi.useRealTimers();
  await h.unmount();
  setTeamStore(null);
  await w?.cleanup();
  w = null;
  await setLanguage('en');
});

describe('the cards', () => {
  it('shows one card per batch with who, which chart, a readable list, the time, the stage its steps go to, and Approve and Refuse', async () => {
    const x = await world();
    await send(x, planBatch);
    await send(x, findingsBatch);
    await open(x);
    expect(h.q('[data-testid="team-charts-waiting"]')!.textContent).toContain('Tooth chart additions waiting for you');
    expect(cards()).toHaveLength(2);
    const plan = card(0);
    expect(plan.textContent).toContain('Dr. Colleague added on the treatment plan chart');
    expect(plan.querySelector('[data-batch-added]')!.textContent).toBe('Crown: 16, 26');
    expect(plan.textContent).toMatch(/Its steps will go to the stage: .+/);
    expect(plan.textContent).toContain('just now');
    expect(plan.querySelector('[data-chart-approve]')!.textContent).toBe('Approve');
    expect(plan.querySelector('[data-chart-refuse]')!.textContent).toBe('Refuse');
    const found = card(1);
    expect(found.textContent).toContain('Dr. Colleague changed the clinical records chart');
    expect(found.querySelector('[data-batch-removed]')!.textContent).toMatch(/^Takes off .*: 36$/);
    expect(found.querySelector('[data-batch-note]')!.textContent).toContain('Odd shadow');
    // nothing in the real case yet
    expect(parseToothPlan((await realCase(x)).widgets.teethPlan).teeth).toEqual({});
    // the team list says who may edit the charts
    expect(h.q('[data-member-charts]')!.textContent).toContain('Tooth charts');
    // the header strip counts them
    expect(h.q('[data-testid="team-part"]')!.textContent).toContain('2 tooth chart additions');
  });

  it('says so when the colleague owns no stage: the lead places the steps himself', async () => {
    const x = await world({ stageIds: [] });
    await send(x, { side: 'plan', ops: [{ fdi: '16', id: 'crown', on: true }] });
    await open(x);
    expect(card().textContent).toContain('No stage was chosen: you place its steps yourself.');
  });

  it('is only for the lead: a colleague has no Approve', async () => {
    const x = await world();
    await send(x, planBatch);
    vi.useFakeTimers({ toFake: ['Date'], now: x.w.server.clock + 5000 });
    await openUserDb(x.col.dbId);
    signInAs(x.col);
    await h.mount(page, `/cases/shared/${x.teamCaseId}`);
    await flush(600);
    expect(h.q('[data-testid="team-charts-waiting"]')).toBeNull();
    expect(h.q('[data-chart-approve]')).toBeNull();
  });
});

describe('Approve', () => {
  it('puts the batch into the real chart, the steps into the colleague\'s stage, says so in the card and a toast, and the card leaves', async () => {
    const x = await world();
    await send(x, planBatch);
    await open(x);
    const approve = h.q('[data-chart-approve]') as HTMLButtonElement;
    await h.click(approve);
    await until(() => card()?.getAttribute('data-state') === 'accepted', 4000);
    expect(card().getAttribute('data-state')).toBe('accepted');
    expect((h.q('[data-chart-approve]') as HTMLButtonElement).disabled).toBe(true);
    expect(mocks.toast).toHaveBeenCalledWith('Approved. It is now part of the case.', { tone: 'ok' });
    const c = await realCase(x);
    expect(parseToothPlan(c.widgets.teethPlan).teeth['16']?.plan).toEqual(['crown']);
    expect(parseToothPlan(c.widgets.teethPlan).teeth['26']?.plan).toEqual(['crown']);
    expect(JSON.stringify(c.steps['1'] ?? [])).toContain('Crown');
    expect(sentDecisions(x)).toBe(1);
    // the card leaves a moment later, and the box with it
    await until(() => cards().length === 0, ANSWERED_STAY_MS + 3000);
    expect(cards()).toHaveLength(0);
    expect(h.q('[data-testid="team-charts-waiting"]')).toBeNull();
    // the colleague's view: it lost its waiting state
    expect((await viewAs(x, 'col')).chartBatches[0]).toMatchObject({ state: 'approved' });
  });

  it('Approve all asks to confirm with the count, then approves every batch', async () => {
    const x = await world();
    await send(x, planBatch);
    await send(x, findingsBatch);
    await open(x);
    const all = h.q('[data-chart-approve-all]') as HTMLButtonElement;
    expect(all.textContent).toBe('Approve all (2)');
    await h.click(all);
    await until(() => cards().every((k) => k.getAttribute('data-state') === 'accepted'), 8000);
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Approve all 2 changes?' }));
    expect(mocks.toast).toHaveBeenCalledWith('All 2 changes approved.', { tone: 'ok' });
    const c = await realCase(x);
    expect(parseToothPlan(c.widgets.teethPlan).teeth['16']?.plan).toEqual(['crown']);
    expect(parseToothChart(c.widgets.teeth).teeth['36']).toBeUndefined();
    expect(parseToothChart(c.widgets.teeth).teeth['46']).toMatchObject({ status: ['other'], note: 'Odd shadow' });
    expect(sentDecisions(x)).toBe(2);
  });

  it('does nothing when the lead does not confirm Approve all', async () => {
    const x = await world();
    await send(x, planBatch);
    await send(x, findingsBatch);
    mocks.confirm.mockImplementation(async () => false);
    await open(x);
    await h.click(h.q('[data-chart-approve-all]'));
    await flush(500);
    expect(sentDecisions(x)).toBe(0);
    expect(cards().every((k) => k.getAttribute('data-state') === 'waiting')).toBe(true);
  });

  it('a failed answer keeps the card as it was and says so; the next try can work', async () => {
    const x = await world();
    await send(x, planBatch);
    let fail = true;
    setTeamStore(wrapStore(x.lead.store, { decideChartEdit: (id, c, d, n) => (fail ? Promise.reject(new Error('no')) : x.lead.store.decideChartEdit(id, c, d, n)) }));
    await open(x);
    await h.click(h.q('[data-chart-approve]'));
    await flush(400);
    expect(cards()).toHaveLength(1);
    expect(card().getAttribute('data-state')).toBe('waiting');
    expect((h.q('[data-chart-approve]') as HTMLButtonElement).disabled).toBe(false);
    expect(mocks.toast).toHaveBeenCalledWith('That could not be saved. The change is still waiting; please try again.', { tone: 'error' });
    expect(parseToothPlan((await realCase(x)).widgets.teethPlan).teeth).toEqual({});
    fail = false;
    await h.click(h.q('[data-chart-approve]'));
    await until(() => card()?.getAttribute('data-state') === 'accepted', 4000);
    expect(parseToothPlan((await realCase(x)).widgets.teethPlan).teeth['16']?.plan).toEqual(['crown']);
  });
});

describe('Refuse', () => {
  it('takes the batch off without touching the chart, sends the reason, and the colleague sees it in the Activity', async () => {
    const x = await world();
    await send(x, planBatch);
    await open(x);
    const reason = card().querySelector('input') as HTMLInputElement;
    expect(reason.maxLength).toBe(300);
    await h.type(reason, 'Please wait for the X-ray');
    await h.click(h.q('[data-chart-refuse]'));
    await until(() => card()?.getAttribute('data-state') === 'declined', 4000);
    expect(mocks.toast).toHaveBeenCalledWith('Refused. Dr. Colleague will see it.', { tone: 'ok' });
    expect(parseToothPlan((await realCase(x)).widgets.teethPlan).teeth).toEqual({});
    const v = await viewAs(x, 'col');
    expect(v.chartBatches[0]).toMatchObject({ state: 'refused', decision: { note: 'Please wait for the X-ray' } });
    await until(() => cards().length === 0, ANSWERED_STAY_MS + 3000);
    expect(cards()).toHaveLength(0);
    // the colleague's own screen: gone from the chart, and the Activity line says why
    await h.unmount();
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date'], now: x.w.server.clock + 5000 });
    await openUserDb(x.col.dbId);
    signInAs(x.col);
    await h.mount(page, `/cases/shared/${x.teamCaseId}?tab=activity`);
    await until(() => !!h.q('[data-testid="activity-panel"] li'));
    const rows = h.all('[data-activity="decision"]').map((r) => r.textContent);
    expect(rows.join(' ')).toContain('declined a tooth chart change');
    expect(rows.join(' ')).toContain('Please wait for the X-ray');
  });

  it('the reason is optional', async () => {
    const x = await world();
    await send(x, planBatch);
    await open(x);
    await h.click(h.q('[data-chart-refuse]'));
    await until(() => card()?.getAttribute('data-state') === 'declined', 4000);
    expect((await viewAs(x, 'col')).chartBatches[0]).toMatchObject({ state: 'refused' });
    expect((await viewAs(x, 'col')).chartBatches[0]!.decision?.note).toBeUndefined();
  });
});

describe('where the lead reviews', () => {
  it('"Review" in the header strip scrolls to the box when only tooth-chart additions wait', async () => {
    const x = await world();
    await send(x, planBatch);
    await open(x);
    const scrolled: Element[] = [];
    (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    await h.click(h.q('[data-testid="team-part-go"]'));
    await flush(100);
    expect(scrolled.map((e) => e.id)).toContain('team-charts-waiting');
  });

  it('speaks Arabic', async () => {
    await setLanguage('ar');
    const x = await world();
    await send(x, planBatch);
    await open(x);
    expect(h.q('[data-testid="team-charts-waiting"]')!.textContent).toContain('إضافات على مخطط الأسنان بانتظار ردّك');
    expect(card().textContent).toContain('أضاف على مخطط خطة العلاج');
    expect(card().querySelector('[data-chart-approve]')!.textContent).toBe('موافقة');
    expect(card().querySelector('[data-chart-refuse]')!.textContent).toBe('رفض');
  });
});
