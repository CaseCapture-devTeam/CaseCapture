import { Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { justifyKey } from '@/domain/types';
import { ME, asRole, flush, harness, plugSampleStore, resetTeamTest, setLanguage, setScreenWidth, setTeams } from './testKit';
import { tourBus } from './tour/hook';
import type { SharedCase } from './store';
import SharedCaseView from './SharedCaseView';

/** The three chapters of the page (Diagnose, Plan, Track): the chain row that is the menu, what each chapter holds, its empty state, and the same words in Arabic. */

const h = harness();
function Where() {
  return <i data-testid="where">{useLocation().search}</i>;
}
const page = (
  <Routes>
    <Route
      path="/cases/shared/:id"
      element={
        <>
          <SharedCaseView />
          <Where />
        </>
      }
    />
    <Route path="/cases/shared" element={<div>list page</div>} />
  </Routes>
);
const where = () => h.q('[data-testid="where"]')!.textContent;
const selected = () => h.all('[role="tab"]').filter((b) => b.getAttribute('aria-selected') === 'true').map((b) => b.getAttribute('data-testid'));
const withBody = (fn: (b: SharedCase['body']) => void) => (c: SharedCase): SharedCase => {
  const body = structuredClone(c.body);
  fn(body);
  return { ...c, body };
};
const both = (...fns: ((c: SharedCase) => SharedCase)[]) => (c: SharedCase): SharedCase => fns.reduce((x, f) => f(x), c);
const seg = (chapter: string) => h.q(`[data-testid="team-tab-${chapter}"]`)!;
const FINDINGS = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '18': { status: ['missing'] }, '16': { status: ['caries.deep'] }, '36': { status: ['caries'] } } };
const PLAN = { formatVersion: 1, teeth: { '16': { plan: ['crown'] }, '18': { plan: ['extraction'] } }, _for: { 'caries.deep': ['crown'], missing: ['extraction'] } }; // the lead chose each one for its problem (neither is a usual choice of it)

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
  tourBus.open = null;
  await setLanguage('en');
  vi.restoreAllMocks();
  setScreenWidth(null);
});

describe('the chain row', () => {
  it('is the tab list: Overview, the three chapters in order with their numbers and small arrows between them, then Activity; no chain card and no chapter header besides it', async () => {
    plugSampleStore(withBody((b) => void (b.widgets = { teeth: FINDINGS, teethPlan: PLAN })));
    await h.mount(page, '/cases/shared/sample-1');
    const list = h.q('[role="tablist"]')!;
    expect(list.hasAttribute('data-cycle-bar')).toBe(true);
    expect(h.all('[role="tab"]').map((t) => t.getAttribute('data-testid'))).toEqual(['team-tab-overview', 'team-tab-diagnose', 'team-tab-plan', 'team-tab-track', 'team-tab-activity']);
    // the number in its circle, the name, and the numbers under it
    expect(seg('diagnose').textContent).toContain('1');
    expect(seg('plan').textContent).toContain('2');
    expect(seg('track').textContent).toContain('3');
    expect(['diagnose', 'plan', 'track'].map((x) => seg(x).querySelector('[data-chapter-name]')!.textContent)).toEqual(['Diagnose', 'Plan', 'Track']);
    // the arrows between the chapters are decoration
    const arrows = [...list.children].filter((el) => el.tagName.toLowerCase() === 'svg');
    expect(arrows).toHaveLength(2);
    expect(arrows.every((a) => a.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(h.q('[data-testid="chain-card"]')).toBeNull();
    expect(h.q('[data-chapter-header]')).toBeNull();
    expect(h.all('[data-cycle-bar]')).toHaveLength(1);
    expect(list.getAttribute('aria-label')).toBe('Parts of this case');
  });

  it('opens a chapter when it is pressed, and fills the open one with the accent colour on every tab', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    await h.click(seg('plan'));
    expect(selected()).toEqual(['team-tab-plan']);
    expect(where()).toBe('?tab=plan');
    expect(h.q('[data-testid="plan-panel"]')).not.toBeNull();
    expect(seg('plan').className).toContain('bg-accent');
    expect(seg('diagnose').className).not.toContain('bg-accent text-on-accent');
    // the row is on the other tabs too, with the same numbers
    const label = seg('track').getAttribute('aria-label');
    await h.click(seg('track'));
    expect(seg('track').getAttribute('aria-label')).toBe(label);
    await h.click(seg('overview'));
    expect(seg('track').getAttribute('aria-label')).toBe(label);
  });

  it('says how many steps are done in Track, the same as the ring in the header', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    const ring = h.q('[data-testid="team-ring"]')!;
    expect(seg('track').getAttribute('aria-label')).toBe(`Track, ${ring.dataset.done} of ${ring.dataset.total} steps`);
  });

  it('counts what the lead recorded: what is planned and what still needs a plan, said with words (and an icon on a PC), a short form for a phone', async () => {
    plugSampleStore(withBody((b) => void (b.widgets = { teeth: FINDINGS, teethPlan: PLAN })));
    await h.mount(page, '/cases/shared/sample-1');
    const toPlan = seg('plan').querySelector('[data-to-plan]')!;
    expect(toPlan.textContent).toBe('1 to plan');
    expect(toPlan.querySelector('svg')).not.toBeNull();
    expect(seg('plan').getAttribute('aria-label')).toMatch(/^Plan, \d+ planned · 1 to plan$/);
    expect(seg('plan').querySelector('.\\@5xl\\:hidden')!.textContent).toBe('1 to plan'); // the shortest form, until the box is wide
    expect(seg('plan').querySelector('[data-chapter-count]')!.className).toContain('text-warn');
    expect(seg('track').querySelector('.\\@5xl\\:hidden')!.textContent).toMatch(/^\d+ of \d+$/);
    expect(seg('diagnose').getAttribute('aria-label')).toMatch(/^Diagnose, \d+ found$/);
  });

  it('follows the live journey: a tick of the viewer moves the number in the row', async () => {
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    const before = seg('track').getAttribute('aria-label');
    const tick = h.q('[data-stage="p:2"] [data-step][data-status="planned"] button')!;
    await h.click(tick);
    await flush(60);
    expect(seg('track').getAttribute('aria-label')).not.toBe(before);
  });
});

describe('the chapters', () => {
  it('start at once: a heading for screen readers, no chain card, and no "Edit in my case" for a colleague', async () => {
    for (const tab of ['diagnose', 'plan', 'track']) {
      await h.mount(page, '/cases/shared/sample-1?tab=' + tab);
      const h2 = h.q(`[data-testid="${tab}-panel"] h2`)!;
      expect(h2.textContent).toBe(tab[0]!.toUpperCase() + tab.slice(1));
      expect(h2.className).toContain('sr-only');
      expect(h.q('[data-chapter-header]')).toBeNull();
      expect(h.q('[data-testid="edit-in-my-case"]')).toBeNull();
      await h.unmount();
    }
  });
});

describe('Diagnose', () => {
  // the chart fold starts open on a PC-wide screen
  beforeEach(() => setScreenWidth(1280));
  it('shows the records and the diagnosis side by side from the xl width (one column below it) and only what the lead filled in', async () => {
    plugSampleStore(withBody((b) => void ((b.widgets = { ...b.widgets, teeth: FINDINGS }), (b.findings = [{ text: 'Deep bite', flag: true }]))));
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(400);
    const layout = h.q('[data-diagnose-layout]')!;
    expect(layout.getAttribute('data-diagnose-layout')).toBe('two');
    expect(layout.className).toContain('xl:grid');
    expect(layout.className).toContain('flex-col');
    expect(h.q('[data-records-column] [data-testid="chart-findings"]')).not.toBeNull();
    // the diagnosis is the editor's own list (dot, badge, camera, star), and comes first
    expect(h.q('[data-diagnosis-column] [data-testid="diagnosis-read"] [data-problem-point]')).not.toBeNull();
    expect(h.q('[data-diagnosis-column] [data-key-star][data-urgent="true"]')).not.toBeNull();
    expect(layout.firstElementChild!.hasAttribute('data-diagnosis-column')).toBe(true);
    // the planning chart and the plan rows belong to the next chapter
    expect(h.q('[data-testid="chart-plan"]')).toBeNull();
    expect(h.q('[data-testid="treatment-plan"]')).toBeNull();
  });

  it('is one column when there is only a diagnosis, and says nothing is recorded when nothing is', async () => {
    plugSampleStore(withBody((b) => void ((b.widgets = {}), (b.findings = [{ text: 'Deep bite', flag: true }]))));
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    expect(h.q('[data-diagnose-layout]')!.getAttribute('data-diagnose-layout')).toBe('one');
    await h.unmount();
    plugSampleStore(
      withBody((b) => {
        b.widgets = {};
        b.findings = [];
        b.problem = {};
      }),
    );
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    expect(h.q('[data-testid="diagnose-empty"]')!.textContent).toContain('Nothing has been recorded yet');
    expect(h.q('[data-diagnose-layout]')).toBeNull();
  });
});

describe('Plan', () => {
  // the chart fold starts open on a PC-wide screen
  beforeEach(() => setScreenWidth(1280));
  const planBody = withBody((b) => {
    b.widgets = { teeth: FINDINGS, teethPlan: PLAN };
    b.plan = [{ ...b.plan[0]!, id: 'row-a', label: 'Restorative', values: ['Veneer: 15, 14', 'Whitening'] }];
    b.casetype = 'Aesthetic';
    b.justify = { [justifyKey('Restorative', 'Whitening')]: 'The patient asked for a brighter smile.' };
  });

  it('holds the planning chart, the plan rows, the treatment steps in order and why this plan, each as a fold', async () => {
    plugSampleStore(planBody);
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    await flush(400);
    const panel = h.q('[data-testid="plan-panel"]')!;
    expect(panel.querySelector('[data-testid="chart-fold-plan"] [data-testid="chart-plan"]')).not.toBeNull();
    expect(panel.querySelector('[data-testid="chart-findings"]')).toBeNull();
    expect(panel.querySelector('[data-testid="case-type"]')!.textContent).toContain('Aesthetic');
    expect(panel.querySelector('[data-plan-row="row-a"] dt')!.textContent).toBe('Restorative');
    const steps = panel.querySelector('[data-testid="plan-steps"]')!;
    expect(steps.querySelector('h2')!.textContent).toContain('Treatment steps, in order');
    expect(steps.querySelector('h2')!.textContent).toContain('4 stages');
    expect(steps.hasAttribute('data-section-fold')).toBe(true);
    const columns = [...steps.querySelectorAll('[data-plan-stage]')];
    expect(columns.length).toBe(4);
    expect(columns[0]!.querySelector('ol li')!.textContent).toMatch(/^1/);
    // read only: nothing to tick or type
    expect(steps.querySelectorAll('input, textarea, select, [role="checkbox"]')).toHaveLength(0);
    expect(steps.querySelector('[data-step] button')).toBeNull();
    const why = panel.querySelector('[data-testid="why-plan"]')!;
    expect(why.textContent).toContain('The patient asked for a brighter smile.');
    expect(why.textContent).toContain('Whitening');
    // the order: chart, plan rows, steps, why
    const order = ['[data-testid="chart-fold-plan"]', '[data-testid="treatment-plan"]', '[data-testid="plan-steps"]', '[data-testid="why-plan"]'].map((s) => [...panel.querySelectorAll('*')].indexOf(panel.querySelector(s)!));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('says the teeth of a step as numbers that never mirror, or as the group they are ("Full mouth") when they are one', async () => {
    plugSampleStore(planBody);
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    await flush(100);
    const first = h.q('[data-plan-stage="p:2"] [data-step]')!;
    const stepKey = first.getAttribute('data-step')!;
    await h.unmount();
    const ALL = ['1', '2'].flatMap((q) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => q + n)).concat(['3', '4'].flatMap((q) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => q + n)));
    for (const [teeth, words] of [[['16', '26'], '16, 26'], [ALL, 'Full mouth']] as const) {
      plugSampleStore(both(planBody, withBody((b) => void (b.journey = { ...(b.journey ?? { v: 1 }), teeth: { ['p:2|' + stepKey]: [...teeth] } } as never))));
      await h.mount(page, '/cases/shared/sample-1?tab=plan');
      await flush(150);
      const badge = h.q('[data-plan-stage="p:2"] [data-step-badge]')!;
      expect(badge.textContent).toBe(words);
      expect(badge.getAttribute('dir')).toBe(words === 'Full mouth' ? null : 'ltr');
      await h.unmount();
    }
  });

  it('reads "Findings and their treatment" under the coverage bar: the editor rows with no buttons, the other problems calm, and the chart after them', async () => {
    plugSampleStore(
      both(
        planBody,
        withBody((b) => {
          b.problem = { '0': [{ text: 'Bruxism', hl: false }] };
        }),
      ),
    );
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    await flush(400);
    const card = h.q('[data-testid="plan-problems"]')!;
    expect(card.querySelector('h3')!.textContent).toBe('Findings and their treatment');
    const rows = [...card.querySelectorAll('[data-problem-row][data-status]')].filter((r) => r.getAttribute('data-status') !== 'no-teeth');
    expect(rows.length).toBeGreaterThan(1);
    expect(card.querySelector('[data-status="planned"] [data-treatments]')).not.toBeNull();
    expect(card.querySelector('[data-status="none"] [data-not-planned]')!.textContent).toContain('Not planned yet');
    expect(card.querySelectorAll('button:not([data-other-toggle]):not([data-findings-toggle]):not([data-dots-note-close])')).toHaveLength(0); // read only: no "Choose a treatment", no tooth buttons (only the folds open and close, and the dots note can be hidden)
    expect(card.querySelector('[data-plan-it]')).toBeNull();
    // the coverage is on TOP, first thing of the chapter, then the findings, then the other problems, then the chart
    expect(h.q('[data-coverage]')!.textContent).toMatch(/^\d+ of \d+ findings have a treatment/);
    const order = ['[data-coverage]', '[data-testid="plan-problems"]', '[data-other-problems]', '[data-testid="chart-fold-plan"]', '[data-testid="plan-read"]'].map((q) => [...document.querySelectorAll('*')].indexOf(document.querySelector(q)!));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // no amber alarm for what is not planned yet: the other problems are calm rows (the fold says how many are without a treatment)
    const other = h.q('[data-other-problems]')!;
    expect(other.innerHTML).not.toMatch(/bg-warn|border-warn|text-warn/);
    expect(other.querySelector('[data-other-summary]')!.textContent).toMatch(/\d+ without a treatment/);
  });

  it('draws no "Findings and their treatment" card while nothing was found, and the chart fold is there on its own', async () => {
    plugSampleStore(withBody((b) => void ((b.widgets = { teethPlan: PLAN }), (b.problem = {}), (b.findings = []))));
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    await flush(300);
    expect(h.q('[data-testid="plan-problems"]')).toBeNull();
    expect(h.q('[data-testid="plan-problems-wrap"]')).toBeNull();
    expect(h.q('[data-testid="chart-fold-plan"]')).not.toBeNull();
  });

  it('hides "Why this treatment" while there are no reasons, and the planning chart when nothing is planned', async () => {
    plugSampleStore(withBody((b) => void (b.widgets = { teeth: FINDINGS })));
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    await flush(200);
    expect(h.q('[data-testid="why-plan"]')).toBeNull();
    expect(h.q('[data-testid="chart-plan"]')).toBeNull();
    expect(h.q('[data-testid="chart-fold-plan"]')).toBeNull();
  });

  it('gives a colleague who may suggest "Suggest a change" under each column, and a viewer none', async () => {
    plugSampleStore(planBody);
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    await flush(200);
    const buttons = h.all('[data-plan-stage] button').filter((b) => b.textContent === 'Suggest a change');
    expect(buttons).toHaveLength(4);
    await h.click(buttons[0]);
    await flush(60);
    expect(h.q('[role="dialog"]')).not.toBeNull();
    await h.unmount();
    plugSampleStore(both(planBody, asRole('viewer')));
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    await flush(200);
    expect(h.all('[data-plan-stage] button')).toHaveLength(0);
    expect(h.all('[data-plan-stage]')).toHaveLength(4);
  });

  it('says there is no plan yet in plain words', async () => {
    plugSampleStore(
      both(
        withBody((b) => {
          b.widgets = {};
          b.plan = [];
          b.justify = {};
          b.steps = {};
          delete b.journey;
        }),
        asRole('viewer'),
      ),
    );
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    expect(h.q('[data-testid="plan-empty"]')!.textContent).toContain('There is no plan yet');
    expect(h.q('[data-testid="plan-steps"]')).toBeNull();
  });
});

describe('Track', () => {
  it('says what is next for everyone, then the bar of all the steps, then the stage cards with today\'s controls', async () => {
    plugSampleStore(asRole('viewer'));
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    expect(h.q('[data-testid="track-next"]')!.textContent).toMatch(/^Next/);
    const barEl = h.q('[data-steps-bar]')!;
    expect(barEl.textContent).toMatch(/^\d+ of \d+ steps/);
    expect(barEl.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(h.all('[data-stage]')).toHaveLength(4);
    expect(h.q('[data-testid="next-step"]')).toBeNull();
    const order = ['[data-testid="track-next"]', '[data-steps-bar]', '[data-stage]'].map((s) => [...document.querySelectorAll('*')].indexOf(document.querySelector(s)!));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('keeps "Your next step · Mark done" for a colleague who owns a stage, without saying the same step twice, and ticking still works', async () => {
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    const strip = h.q('[data-testid="next-step"]')!;
    expect(strip.querySelector('[data-testid="next-mark-done"]')).not.toBeNull();
    expect(strip.hasAttribute('data-tour')).toBe(false); // the stage card carries the tour's "my stage" anchor here
    expect(h.all('[data-tour="my-stage"]')).toHaveLength(1);
    await h.click(strip.querySelector('[data-testid="next-mark-done"]'));
    await flush(60);
    expect(h.all('[data-stage="p:2"] [data-status="done"]').length).toBeGreaterThan(0);
  });

  it('says there are no steps yet in plain words', async () => {
    plugSampleStore(
      both(
        withBody((b) => {
          b.steps = {};
          delete b.journey;
        }),
        asRole('viewer'),
      ),
    );
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    expect(h.q('[data-testid="track-empty"]')!.textContent).toContain('No steps yet');
    expect(h.q('[data-steps-bar]')).toBeNull();
  });
});

describe('Arabic', () => {
  it('speaks the chapters\' own words (التشخيص، الخطة، المتابعة) in the tabs, the chain and the headers, with no key left showing', async () => {
    await setLanguage('ar');
    plugSampleStore(withBody((b) => void (b.widgets = { teeth: FINDINGS, teethPlan: PLAN })));
    await h.mount(page, '/cases/shared/sample-1');
    expect(['diagnose', 'plan', 'track'].map((c) => /(التشخيص|الخطة|المتابعة)/.exec(seg(c).textContent!)![1])).toEqual(['التشخيص', 'الخطة', 'المتابعة']);
    for (const tab of ['diagnose', 'plan', 'track']) {
      await h.click(h.q(`[data-testid="team-tab-${tab}"]`));
      await flush(400);
      await h.openFolds();
      expect(h.q(`[data-testid="${tab}-panel"] h2`)!.textContent).toBe({ diagnose: 'التشخيص', plan: 'الخطة', track: 'المتابعة' }[tab]);
      expect(h.body()).not.toMatch(/\{\{|team\.page|team\.view|cycle\./);
      expect(h.q('[data-cycle-bar]')!.outerHTML).not.toMatch(/\b(ml|mr|pl|pr|left|right)-\d/);
      expect(document.documentElement.dir).toBe('rtl');
    }
  });
});

describe('the lead', () => {
  it('has no "Edit in my case" link when the case is not on this device (and a colleague never does)', async () => {
    plugSampleStore(asRole('viewer'));
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    expect(h.q('[data-testid="edit-in-my-case"]')).toBeNull();
    await h.unmount();
    plugSampleStore((c) => ({ ...c, members: c.members.map((m) => (m.userId === ME.userId ? { ...m, role: 'lead' as const, stageIds: undefined } : m)) }));
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    await flush(100);
    expect(h.q('[data-testid="edit-in-my-case"]')).toBeNull(); // the lead's case is looked up on this device: the sample has none
  });
});

