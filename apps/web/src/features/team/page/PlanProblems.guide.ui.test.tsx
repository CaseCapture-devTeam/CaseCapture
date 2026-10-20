import { Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { openUserDb } from '@/storage/db';
import { useSession } from '@/features/auth/session';
import { askVerdict, usePlanChartAsk } from '@/features/specialties/widgets/teeth/planChartAsk';
import { $, $$, chooseBySearch, click, setupDom } from '@/features/specialties/widgets/ui.testkit';
import SharedCaseView from '../SharedCaseView';
import type { World } from '../teamHarness';
import { flush, harness, resetTeamTest, setLanguage } from '../testKit';
import { sharedWorld, signInAs } from '../uiWorld';
import { setTeamStore } from '../useTeam';

/**
 * "Choose a treatment" on the team page's Plan chapter: a colleague who may edit the charts gets the page's own pop-up on the problem's teeth (one batch, waiting for the
 * lead, and the row says so), the lead with his case on this device is taken to its Plan chapter with the pop-up asked for, and everyone else reads.
 */

vi.setConfig({ testTimeout: 60000 });
const h = harness();
let w: World | null = null;
type Shared = Awaited<ReturnType<typeof sharedWorld>>;

function Where() {
  const l = useLocation();
  return <i data-testid="where">{l.pathname + l.search}</i>;
}
const page = (
  <Routes>
    <Route path="/cases/shared/:id" element={<SharedCaseView />} />
    <Route path="/cases/shared" element={<div>list</div>} />
    <Route path="/cases/:id/:step" element={<Where />} />
  </Routes>
);
const setMedia = (match: (q: string) => boolean) => {
  window.matchMedia = ((q: string) => ({ matches: match(q), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
};
const wide = (q: string) => q.includes('min-width');

const FINDINGS = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '16': { status: ['caries.deep'] }, '26': { status: ['caries.deep'] }, '36': { status: ['missing'] } }, _groups: { 'caries.deep': [['16', '26']] } };
const withFindings = (c: CaseRecord) => {
  c.widgets = { teeth: FINDINGS };
};

async function until(ok: () => boolean, ms = 6000): Promise<void> {
  for (let waited = 0; waited < ms && !ok(); waited += 100) await flush(100);
}
/** The chart is in a fold that is closed on a phone and a tablet (open from a PC-wide screen): a colleague opens it first. */
const openChartFold = async () => {
  for (const f of h.all('[data-testid^="chart-fold-"][data-open="false"]')) await h.click(f.querySelector('button[aria-expanded]'));
};
const open = async (world: Shared, tab = 'plan') => {
  w = world.w;
  vi.useFakeTimers({ toFake: ['Date'], now: world.w.server.clock + 5000 });
  await h.mount(page, `/cases/shared/${world.teamCaseId}?tab=${tab}`);
  await flush(50);
  await openChartFold();
  await until(() => !!$('[data-testid="plan-problems"]') && !!$('[data-problem-row]') && (!$('[data-tour="charts"]') || !!$('[data-testid="tooth-charts"]')));
};
const member = (over: Parameters<typeof sharedWorld>[0] = {}) => sharedWorld({ as: 'member', role: 'contributor', stageIds: ['p:1'], charts: true, prepare: withFindings, ...over });

const clean = (s: string | null | undefined) => (s ?? '').replace(/[⁦⁩]/g, '');
const rows = () => $$('[data-problem-row]', $('[data-testid="plan-problems"]')!);
const rowOf = (needle: string) => rows().find((r) => clean(r.textContent).includes(needle))!;
const planIt = (needle: string) => rowOf(needle).querySelector<HTMLButtonElement>('[data-plan-it]');
const badge = (needle: string) => rowOf(needle).querySelector<HTMLElement>('[data-problem-teeth]')!;
const selected = () => $$<SVGGElement>('[data-fdi]').filter((g) => g.getAttribute('aria-pressed') === 'true').map((g) => g.dataset.fdi!).sort();
const heading = () => ($('[data-tooth-popup] h2') ?? $('[role="dialog"] h2'))?.textContent ?? null;
const panel = () => $('[data-chart-panel]')!;
const done = () => click($('[data-popup-done]'));
const sentCount = (world: Shared) => world.w.server.peek(world.teamCaseId)!.entries.filter((e) => e.kind === 'chart').length;

beforeAll(() => {
  setupDom();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  setMedia(wide);
  useSession.setState({ online: true });
  usePlanChartAsk.setState({ pending: null });
});
afterEach(async () => {
  vi.useRealTimers();
  await h.unmount();
  setTeamStore(null);
  resetTeamTest();
  await w?.cleanup();
  w = null;
  usePlanChartAsk.setState({ pending: null });
  setMedia(() => false);
  await setLanguage('en');
});

describe('a colleague who may edit the charts', () => {
  it('gets "Choose a treatment" and a tooth button on every row, and the pop-up opens on the unplanned teeth of that row', async () => {
    const world = await member();
    await open(world);
    expect(rowOf('Caries').getAttribute('data-status')).toBe('none');
    expect(clean(rowOf('Caries').querySelector('[data-not-planned]')!.textContent)).toBe('Not planned yet');
    expect(badge('Caries').tagName).toBe('BUTTON');
    expect(badge('Caries').getAttribute('aria-label')).toBe('Plan teeth 16, 26');
    expect(badge('Missing').getAttribute('aria-label')).toBe('Plan tooth 36');
    click(planIt('Caries'));
    await flush(80);
    expect($('[data-tooth-popup]')).not.toBeNull(); // the page's own chart, not the editor's
    expect(usePlanChartAsk.getState().pending).toBeNull(); // taken by the team page's chart
    expect(selected()).toEqual(['16', '26']);
    expect(heading()).toContain('2 teeth');
    expect(sentCount(world)).toBe(0);
  });

  it('sends ONE batch when the pop-up closes, and then the row says whose choice waits for the lead, with a clock, without a second "Choose a treatment"', async () => {
    const world = await member();
    await open(world);
    const button = planIt('Caries')!;
    button.focus();
    click(button);
    await flush(80);
    chooseBySearch(panel(), 'Crown', 'crown');
    await flush(50);
    expect(sentCount(world)).toBe(0);
    done();
    await flush(500);
    expect(sentCount(world)).toBe(1);
    const row = rowOf('Caries');
    const waiting = row.querySelector('[data-plan-waiting]')!;
    expect(clean(waiting.textContent)).toBe('You chose Crown · waiting for the lead');
    expect(waiting.querySelector('svg')).not.toBeNull();
    // the numbers still tell the truth: not planned until the lead answers; but nothing nags for the same teeth
    expect(row.getAttribute('data-status')).toBe('none');
    expect(row.querySelector('[data-not-planned]')).toBeNull();
    expect(row.querySelector('[data-plan-it]')).toBeNull();
    // the keyboard goes back to the row (its button is gone, so the tooth button)
    expect(document.activeElement).toBe(badge('Caries'));
    // the other problem is untouched: still asks
    expect(planIt('Missing')).not.toBeNull();
    expect(rowOf('Missing').querySelector('[data-plan-waiting]')).toBeNull();
  });

  it("the tooth button of a row opens the pop-up on all the row's teeth", async () => {
    const world = await member();
    await open(world);
    click(badge('Caries'));
    await flush(80);
    expect(selected()).toEqual(['16', '26']);
  });

  it('on a tablet the pop-up is the bottom sheet, with the same teeth', async () => {
    setMedia(() => false);
    const world = await member();
    await open(world);
    click(planIt('Missing'));
    await flush(80);
    expect($('[role="dialog"]')).not.toBeNull();
    expect($('[data-tooth-popup]')).toBeNull();
    expect(selected()).toEqual(['36']);
  });

  it('says it in Arabic too', async () => {
    const world = await member();
    await open(world);
    await setLanguage('ar');
    await flush(50);
    // the problem's words follow the language in use too (the case was written in English)
    click(planIt('مفقود'));
    await flush(80);
    chooseBySearch(panel(), 'Implant', 'implant');
    await flush(50);
    done();
    await flush(500);
    const waiting = rowOf('36').querySelector('[data-plan-waiting]')!;
    expect(clean(waiting.textContent)).toBe('اخترت زرعة · بانتظار القائد');
  });
});

describe('everyone else on the team page reads', () => {
  it('a colleague WITHOUT the charts permission: no buttons', async () => {
    const world = await member({ charts: false });
    await open(world);
    expect(rows().length).toBeGreaterThan(1);
    // (the folded "Findings" line is a disclosure to read, not a button that plans or changes anything)
    expect($$('button:not([data-findings-toggle]):not([data-other-toggle])', $('[data-testid="plan-problems"]')!)).toHaveLength(0);
    expect($('[data-plan-it]')).toBeNull();
  });

  it('a viewer: no buttons', async () => {
    const world = await member({ role: 'viewer', stageIds: [], charts: false });
    await open(world);
    expect(rows().length).toBeGreaterThan(1);
    // (the folded "Findings" line is a disclosure to read, not a button that plans or changes anything)
    expect($$('button:not([data-findings-toggle]):not([data-other-toggle])', $('[data-testid="plan-problems"]')!)).toHaveLength(0);
  });
});

describe('the lead with his case on this device', () => {
  it('"Choose a treatment" takes him to the Plan chapter of his case, with the pop-up asked for on those teeth (for the editor\'s chart only)', async () => {
    const world = await sharedWorld({ prepare: withFindings });
    await open(world);
    expect(badge('Caries').getAttribute('aria-label')).toBe('Plan teeth 16, 26');
    click(planIt('Caries'));
    await flush(60);
    expect($('[data-testid="where"]')!.textContent).toBe(`/cases/${world.c.id}/plan`);
    const pending = usePlanChartAsk.getState().pending!;
    expect(pending).toMatchObject({ target: 'editor', caseId: world.c.id, teeth: ['16', '26'] });
    expect(pending.rowId).toBeTruthy();
    expect(pending.expires).toBeGreaterThan(Date.now());
    // the editor's chart of that case takes it; the team page's chart and another case's editor do not
    expect(askVerdict(pending, { hosted: false, caseId: world.c.id })).toBe('mine');
    expect(askVerdict(pending, { hosted: true, caseId: world.c.id })).toBe('other');
    expect(askVerdict(pending, { hosted: false, caseId: 'another-case' })).toBe('stale');
  });

  it("the tooth button asks for all the row's teeth", async () => {
    const world = await sharedWorld({ prepare: withFindings });
    await open(world);
    click(badge('Missing'));
    await flush(60);
    expect(usePlanChartAsk.getState().pending).toMatchObject({ target: 'editor', teeth: ['36'] });
    expect($('[data-testid="where"]')!.textContent).toBe(`/cases/${world.c.id}/plan`);
  });

  it("sees a colleague's choice that waits for him in words and is not asked again for those teeth", async () => {
    const world = await member();
    await open(world);
    click(planIt('Caries'));
    await flush(80);
    chooseBySearch(panel(), 'Crown', 'crown');
    await flush(50);
    done();
    await flush(500);
    expect(sentCount(world)).toBe(1);
    await h.unmount();
    vi.useRealTimers();
    // now the lead opens his page
    await openUserDb(world.lead.dbId);
    signInAs(world.lead);
    await world.syncLead();
    await open(world);
    const waiting = rowOf('Caries').querySelector('[data-plan-waiting]')!;
    expect(clean(waiting.textContent)).toBe('Dr. Colleague chose Crown · waiting for your approval');
    expect(rowOf('Caries').querySelector('[data-plan-it]')).toBeNull();
    expect(rowOf('Caries').querySelector('[data-not-planned]')).toBeNull();
    expect(badge('Caries').tagName).toBe('BUTTON');
  });
});
