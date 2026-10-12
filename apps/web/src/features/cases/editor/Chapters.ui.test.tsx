import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { useEditor } from '@/app/stores';
import { justifyKey } from '@/domain/types';
import { buildAppWords } from '@/features/cases/appWords';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { closeUserDb, openUserDb } from '@/storage/db';
import { chartOf, current, findingTexts, openCase, planOf, problemTexts, resetPlanFold, setCycle, writeTool } from '../cycle/cycle.testkit';
import { CycleBar, type Chapter } from './CycleBar';
import { DiagnoseStep } from './DiagnoseStep';
import { PlanChapter } from './PlanChapter';
import { TrackStep } from './TrackStep';

vi.setConfig({ testTimeout: 20000 });
let root: Root | null = null;
let host: HTMLElement | null = null;
let here = '';

function Where() {
  here = useLocation().pathname;
  return null;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  setCycle(true);
  resetPlanFold();
  await i18n.changeLanguage('en');
  await openUserDb('chapters-test');
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:ui');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  act(() => root?.unmount());
  closeUserDb();
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  setCycle(null);
  applyDir('en');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[`/cases/${current().id}/diagnose`]}>
        <Where />
        <Routes>
          <Route path="/cases/:id/:step?" element={node} />
        </Routes>
      </MemoryRouter>,
    ),
  );
}
const $ = <T extends Element = HTMLElement>(sel: string) => host!.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string) => [...host!.querySelectorAll<T>(sel)];
const click = (el: Element | null | undefined) => act(async () => void (el as HTMLElement | undefined)?.click());
// the tooth numbers are wrapped in invisible direction marks (so they read the same inside Arabic): they are not words
const clean = (s: string | null | undefined) => (s ?? '').replace(/[⁦⁩]/g, '');
const text = () => clean(host!.textContent);
const stars = () => $$<HTMLButtonElement>('[data-key-star]');
const starOf = (chip: string) => stars().find((b) => b.getAttribute('aria-label')?.endsWith(chip))!;

describe('the Diagnose chapter', () => {
  beforeEach(async () => {
    openCase('prostho');
    writeTool('teeth', chartOf({ '36': ['missing'], '16': ['caries.initial'], '21': ['pulp.necrosis'] }));
  });

  it('holds ONE list of problems, the ones the records wrote, under the bar', async () => {
    await mount(<DiagnoseStep clinical={null} />);
    expect($('[data-cycle-bar]')).not.toBeNull();
    expect($('#diagnosis-title')?.textContent).toBe('Problems');
    // no second list: no "Key findings" block, no column headings
    expect($('#key-findings-title')).toBeNull();
    expect($('#problem-list-title')).toBeNull();
    expect(text()).not.toContain('Tap a finding to flag it');
    // every problem once: the teeth in a badge, the plain name beside it
    expect($$('[data-problem-point]')).toHaveLength(3);
    expect($$('[data-problem-point] [data-problem-teeth]').map((b) => clean(b.textContent))).toEqual(['36', '16', '21']);
    expect($$('[data-problem-name] bdi').map((n) => clean(n.textContent))).toEqual(['Missing', 'Caries · initial', 'Pulp necrosis']);
    // the key findings (a dead pulp matters, an initial lesion does not)
    expect(findingTexts(current())).toEqual(['Missing: 36', 'Pulp necrosis: 21']);
    expect($('[data-write-from-records]')).toBeNull();
  });

  it('shows the clinical records above the diagnosis when the specialty has any (the editor passes them in)', async () => {
    await mount(<DiagnoseStep clinical={<section data-clinical-probe>Clinical records</section>} />);
    const probe = $('[data-clinical-probe]')!;
    const diagnosis = $('[data-diagnosis]')!;
    expect(probe.compareDocumentPosition(diagnosis) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('every problem chip has a star; it is lit for a key finding and a tap flips it in one undo step', async () => {
    await mount(<DiagnoseStep clinical={null} />);
    expect(stars()).toHaveLength(3);
    expect(starOf('Pulp necrosis: 21').getAttribute('aria-pressed')).toBe('true');
    expect(starOf('Caries · initial: 16').getAttribute('aria-pressed')).toBe('false');
    useEditor.setState({ past: [], future: [] });
    await click(starOf('Caries · initial: 16'));
    expect(findingTexts(current())).toContain('Caries · initial: 16');
    expect(starOf('Caries · initial: 16').getAttribute('aria-pressed')).toBe('true');
    expect(useEditor.getState().past).toHaveLength(1);
    await click(starOf('Caries · initial: 16'));
    expect(findingTexts(current())).not.toContain('Caries · initial: 16');
    expect(starOf('Caries · initial: 16').getAttribute('aria-pressed')).toBe('false');
    // the problem itself stays in the list
    expect(problemTexts(current())['2']).toContain('Caries · initial: 16');
  });

  it('the star is a real button the keyboard reaches', async () => {
    await mount(<DiagnoseStep clinical={null} />);
    const star = starOf('Caries · initial: 16');
    expect(star.tagName).toBe('BUTTON');
    expect(star.type).toBe('button');
    act(() => star.focus());
    expect(document.activeElement).toBe(star);
    expect(star.className).toContain('size-11'); // a 44px target
  });

  it('follows the records live: a new record writes its chip into the lists on screen', async () => {
    await mount(<DiagnoseStep clinical={null} />);
    await act(async () => writeTool('teeth', chartOf({ '36': ['missing'], '16': ['caries.initial'], '21': ['pulp.necrosis'], '46': ['implant.failing'] })));
    expect(text()).toContain('Implant · failing / loose');
    expect($$('[data-problem-teeth]').map((b) => clean(b.textContent))).toContain('46');
    expect(stars()).toHaveLength(4);
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await mount(<DiagnoseStep clinical={null} />);
    expect($('#diagnosis-title')?.textContent).toBe('المشكلات');
    expect($('#key-findings-title')).toBeNull();
    // The finding was written while the app was in English; in Arabic it is SHOWN in Arabic (the saved words stay as they are).
    const c = useEditor.getState().c!;
    const inArabic = buildAppWords(c, treeFor(c)).say('Caries · initial: 16', 'ar');
    expect(inArabic).not.toBe('Caries · initial: 16');
    expect(inArabic).toMatch(/: 16$/);
    expect(starOf(inArabic).getAttribute('aria-label')).toContain('من أهم النتائج');
    expect(text()).not.toContain('Caries · initial: 16');
  });
});

describe('an older case in the Diagnose chapter: nothing is written by opening', () => {
  beforeEach(() => {
    openCase('prostho');
    useEditor.setState((s) => ({ c: { ...s.c!, widgets: { teeth: chartOf({ '36': ['missing'], '16': ['caries.deep'] }) } }, past: [], future: [] }));
  });

  it('shows the one-tap button, and the case is exactly as it was', async () => {
    const before = structuredClone(current());
    await mount(<DiagnoseStep clinical={null} />);
    expect($('[data-write-from-records]')?.textContent).toContain('Write it from my records');
    expect(text()).toContain('Diagnosis not written yet.');
    expect(current()).toEqual(before);
    expect(useEditor.getState().past).toHaveLength(0);
    expect(stars()).toHaveLength(0);
  });

  it('writes the diagnosis in one undo step, then the button is gone', async () => {
    await mount(<DiagnoseStep clinical={null} />);
    await click($('[data-write-from-records]'));
    expect(text()).toContain('Caries · deep');
    expect(stars()).toHaveLength(2);
    expect($('[data-write-from-records]')).toBeNull();
    expect(useEditor.getState().past).toHaveLength(1);
    await act(async () => useEditor.getState().undo());
    expect(problemTexts(current())).toEqual({});
    expect($('[data-write-from-records]')).not.toBeNull();
  });

  it('says it in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await mount(<DiagnoseStep clinical={null} />);
    expect($('[data-write-from-records]')?.textContent).toContain('اكتبه من سجلاتي');
  });
});

describe('the bar across the chapters', () => {
  beforeEach(() => {
    openCase('prostho');
    writeTool('teeth', chartOf({ '16': ['caries.deep'], '26': ['caries.deep'], '36': ['missing'] }));
    useEditor.getState().update((d) => {
      d.widgets = { ...d.widgets, teethPlan: planOf({ '16': ['rct'], '26': ['rct'] }) };
      d.steps = { '0': [{ text: 'Root canal', hl: false }, { text: 'Crown', hl: false }] };
      d.journey = { v: 1, marks: { 'p:0|root canal': { s: 'done' } } } as never;
    });
  });
  const barText = (chapter: Chapter) => $(`[data-chapter="${chapter}"]`)!.textContent!.replace(/\s+/g, ' ');

  it('says what was found, what is planned and still to plan, and how far the steps are', async () => {
    await mount(<CycleBar current="plan" />);
    expect(barText('diagnose')).toContain('Diagnose');
    expect(barText('diagnose')).toContain('2 found');
    expect(barText('plan')).toContain('1 planned');
    expect(barText('plan')).toContain('1 to plan');
    expect(barText('track')).toContain('1 of 2 steps');
  });

  it('marks the chapter being worked on with aria-current, and nothing else', async () => {
    for (const chapter of ['diagnose', 'plan', 'track'] as const) {
      await mount(<CycleBar current={chapter} />);
      expect($$('[data-chapter][aria-current="step"]').map((a) => a.getAttribute('data-chapter'))).toEqual([chapter]);
      act(() => root?.unmount());
      host?.remove();
    }
  });

  it('"to plan" is a warning in words with an icon, never colour alone', async () => {
    await mount(<CycleBar current="plan" />);
    const warn = $('[data-to-plan]')!;
    expect(warn.textContent).toContain('1 to plan');
    expect(warn.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(warn.className).toContain('text-warn');
  });

  it('shows no warning when everything is planned', async () => {
    useEditor.getState().update((d) => {
      d.widgets = { ...d.widgets, teethPlan: planOf({ '16': ['rct'], '26': ['rct'], '36': ['implant'] }) };
    });
    await mount(<CycleBar current="plan" />);
    expect($('[data-to-plan]')).toBeNull();
    expect(barText('plan')).toContain('2 planned');
  });

  it('a segment is a link to its chapter, reachable by keyboard', async () => {
    await mount(<CycleBar current="diagnose" />);
    const link = $<HTMLAnchorElement>('[data-chapter="track"]')!;
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe(`/cases/${current().id}/track`);
    act(() => link.focus());
    expect(document.activeElement).toBe(link);
    await click(link);
    expect(here).toBe(`/cases/${current().id}/track`);
  });

  it('is a labelled navigation with the three chapters in order, in Arabic too (with the arrows turned round)', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await mount(<CycleBar current="plan" />);
    const nav = $('[data-cycle-bar]')!;
    expect(nav.getAttribute('aria-label')).toBe('مسار الحالة');
    expect($$('[data-chapter]').map((a) => a.getAttribute('data-chapter'))).toEqual(['diagnose', 'plan', 'track']);
    expect(barText('diagnose')).toContain('التشخيص');
    expect(barText('plan')).toContain('بانتظار الخطة: 1');
    expect(barText('track')).toContain('1 من 2 خطوات');
    expect(nav.querySelector('svg.rtl\\:rotate-180')).not.toBeNull();
  });
});

describe('the Plan chapter', () => {
  beforeEach(() => {
    openCase('prostho');
    writeTool('teeth', chartOf({ '16': ['caries.deep'], '26': ['caries.deep'], '36': ['missing'], '46': ['implant.failing'] }));
  });
  const rows = () => $$('[data-problem-row]');
  // the tooth badge says which teeth; the words keep the problem only ("Caries · deep")
  const row = (needle: string) => rows().find((r) => clean(r.textContent).includes(needle))!;

  it('lists each problem with its treatment, or a warning with a button when its teeth are not planned', async () => {
    useEditor.getState().update((d) => {
      d.widgets = { ...d.widgets, teethPlan: planOf({ '16': ['rct'], '26': ['rct', 'crown'] }, { _for: { 'caries.deep': ['crown'] } }) }; // a crown is no usual choice for a deep caries: the dentist chose it for this problem
    });
    await mount(<PlanChapter />);
    expect($('[data-cycle-bar]')).not.toBeNull();
    expect($('[data-problems-treatment]')?.textContent).toContain('Problems and their treatment');
    const planned = row('Caries · deep');
    expect(planned.getAttribute('data-status')).toBe('planned');
    expect(planned.textContent).toContain('Root canal');
    expect(planned.textContent).toContain('Crown');
    expect(planned.textContent).toContain('No step yet'); // planned before steps were made by themselves: each treatment says so and can add its step
    expect(clean(planned.querySelector('[data-problem-teeth]')?.textContent)).toBe('16, 26');
    const open = row('Missing');
    expect(open.getAttribute('data-status')).toBe('none');
    expect(open.textContent).toContain('Not planned yet');
    expect(open.textContent).toContain('Usual choice: Implant');
    expect(open.querySelector('[data-plan-it]')?.textContent).toBe('Choose a treatment');
    expect(planned.querySelector('[data-plan-it]')).toBeNull();
  });

  it('a partly planned problem says which teeth are still open', async () => {
    useEditor.getState().update((d) => {
      d.widgets = { ...d.widgets, teethPlan: planOf({ '16': ['rct'] }) };
    });
    await mount(<PlanChapter />);
    expect(row('Caries · deep').getAttribute('data-status')).toBe('partly');
    expect(clean(row('Caries · deep').textContent)).toContain('Tooth 26 is not planned yet');
  });

  it('"Choose a treatment" unfolds the planning chart (folded while nothing is planned) and asks it for its pop-up on the teeth of the problem, with no hint line', async () => {
    await mount(<PlanChapter />);
    expect($('[data-plan-chart="collapsed"]')).not.toBeNull(); // nothing planned yet: the chart is folded away
    await click(row('Missing').querySelector('[data-plan-it]'));
    expect($('[data-plan-chart="open"]')).not.toBeNull(); // and "Choose a treatment" opened it
    expect(clean(row('Missing').textContent)).not.toContain('Tap 36');
    expect(clean(row('Missing').textContent)).not.toContain('planning chart is on the page');
  });

  it('numbers the teeth the way the chart does', async () => {
    useEditor.getState().update((d) => {
      d.widgets = { ...d.widgets, teeth: { ...(d.widgets.teeth as object), system: 'Universal' } };
    });
    await mount(<PlanChapter />);
    const badge = row('Missing').querySelector('[data-problem-teeth]')!;
    expect(clean(badge.textContent)).toBe('19');
    expect(badge.getAttribute('aria-label')).toBe('Plan tooth 19');
  });

  it('a problem that is not tied to teeth is listed without a status', async () => {
    useEditor.getState().update((d) => {
      d.problem['1'] = [{ text: 'Bruxism', hl: false }];
    });
    await mount(<PlanChapter />);
    expect(row('Bruxism').getAttribute('data-status')).toBe('no-teeth');
    expect(row('Bruxism').querySelector('[data-plan-it]')).toBeNull();
  });

  it('says so when nothing was found yet', async () => {
    openCase('prostho');
    await mount(<PlanChapter />);
    expect(text()).toContain('Nothing found yet.');
  });

  it('keeps the plan summary below the list, folded to one line', async () => {
    await mount(<PlanChapter />);
    const list = $('[data-problems-treatment]')!;
    const plan = $('[data-fold="summary"]')!;
    expect(plan.textContent).toContain('Plan summary for the files');
    expect(list.compareDocumentPosition(plan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('"Why this plan" is folded to one line, opens on a tap, and stays closed (with its summary) when there are reasons', async () => {
    await mount(<PlanChapter />);
    const toggle = () => $<HTMLButtonElement>('[data-why-plan] button[aria-expanded]')!;
    expect(toggle().textContent).toContain('Why this plan');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    await click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect($('[data-why-plan]')?.textContent).toContain('Fill in the treatment plan first');
    act(() => root?.unmount());
    host?.remove();
    resetPlanFold();
    useEditor.getState().update((d) => {
      d.plan[0].values = ['Zirconia crown'];
      d.justify[justifyKey(d.plan[0].label, 'Zirconia crown')] = 'Aesthetics';
    });
    await mount(<PlanChapter />);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect($('[data-why-plan] [data-fold-summary]')?.textContent).toBe('1 reason written');
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await mount(<PlanChapter />);
    expect($('[data-problems-treatment]')?.textContent).toContain('المشكلات وعلاجها');
    // The problem's name was written in English; the row shows it in Arabic now, with the Arabic "not planned yet".
    const waiting = rows().find((r) => clean(r.textContent).includes('لم تُخطَّط بعد'));
    expect(waiting).toBeTruthy();
    expect(clean(waiting!.textContent)).not.toContain('Missing');
    expect($('[data-why-plan]')?.textContent).toContain('لماذا هذه الخطة');
  });
});

describe('the Track chapter', () => {
  it('is the treatment journey under the bar', async () => {
    openCase('prostho');
    await mount(<TrackStep />);
    expect($('[data-cycle-bar]')).not.toBeNull();
    expect($$('h2').map((h) => h.textContent)).toContain('Track');
    expect($('[data-journey-mode="track"]')).not.toBeNull();
  });

  it('is the plain list of phases while the owner\'s journey switch is off', async () => {
    openCase('prostho');
    const { DEFAULT_GLOBAL_FEATURES } = await import('@casecapture/shared');
    const { useAppConfig } = await import('@/features/appconfig/store');
    useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, journey: false, cycle: true } } as never });
    await mount(<TrackStep />);
    expect($('[data-cycle-bar]')).not.toBeNull();
    expect($$('h2').map((h) => h.textContent)).not.toContain('Treatment journey');
    expect($$('h3').length).toBeGreaterThan(0);
  });
});
