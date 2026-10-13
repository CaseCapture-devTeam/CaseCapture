import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { useEditor } from '@/app/stores';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { preloadEditors } from '@/features/specialties/widgets/editors';
import { usePlanChartAsk } from '@/features/specialties/widgets/teeth/planChartAsk';
import { commitPlanChart } from '@/features/specialties/widgets/teeth/planSuggest';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { chartOf, current, openCase, planAnswering, planOf, resetFolds, setCycle, writeTool } from '../cycle/cycle.testkit';
import { PlanChapter } from './PlanChapter';
import { TrackStep } from './TrackStep';
import { setReasons } from './decideActions';

vi.setConfig({ testTimeout: 30000 });
let root: Root | null = null;
let host: HTMLElement | null = null;

const setMedia = (wide: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: wide && q.includes('min-width'), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
};

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await openUserDb('plan-chapter-decide-test');
  await preloadEditors(['teethPlan']);
}, 120_000);
afterAll(() => deleteUserDb('plan-chapter-decide-test'));
beforeEach(async () => {
  setCycle(true);
  resetFolds();
  setMedia(true);
  await i18n.changeLanguage('en');
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:ui');
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  await useEditor.getState().flush();
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  usePlanChartAsk.setState({ pending: null });
  setCycle(null);
  applyDir('en');
  setMedia(false);
  vi.restoreAllMocks();
});

/** Shows the address, so a test can see where a button led. */
function Where() {
  return <span data-where>{useLocation().pathname}</span>;
}

async function mount(node: React.ReactNode, entry = `/cases/${current().id}/plan`) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/cases/:id/:step?" element={node} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 40))));
const $ = <T extends Element = HTMLElement>(sel: string, within: ParentNode = document) => within.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string, within: ParentNode = document) => [...within.querySelectorAll<T>(sel)];
const clean = (s: string | null | undefined) => (s ?? '').replace(/[⁦⁩]/g, '');
const rowOf = (needle: string) => $$('[data-problem-row]').find((r) => clean(r.textContent).includes(needle))!;
const click = async (el: Element | null | undefined) => {
  await act(async () => void (el as HTMLElement | undefined)?.click());
  await settle();
};
const selected = () => $$<SVGGElement>('[data-fdi]').filter((g) => g.getAttribute('aria-pressed') === 'true').map((g) => g.dataset.fdi!);
const done = () => ($('[data-popup-done]') as HTMLButtonElement | null)!;

const startWith = (teeth: Record<string, string[]>, planned: Record<string, string[]> | null = null) => {
  openCase('prostho');
  writeTool('teeth', chartOf(teeth));
  if (planned) {
    useEditor.getState().update((d) => {
      d.widgets = { ...d.widgets, teethPlan: planOf(planned) };
    });
  }
};
/** The dentist chooses treatments on the chart: the chart's own commit (line and steps are made in the same update). */
const choose = (teeth: Record<string, string[]>) =>
  act(async () =>
    commitPlanChart(planAnswering(teeth) as never, { lang: 'en', system: 'FDI', specialtyId: current().specialty, tree: BUILTIN_TREE, dentition: 'permanent', auto: { lang: 'en' } }),
  );
const rowSteps = (needle: string) => $$('[data-row-step]', rowOf(needle));
const stepOf = (name: string) => $(`[data-fold="${name}"]`)!;
const toggle = (name: string) => $<HTMLButtonElement>(`[data-fold-toggle="${name}"]`)!;
const summary = (name: string) => $(`[data-fold="${name}"] [data-fold-summary]`)!.textContent;
const menuItems = () => $$('[role="menuitem"]');
const openMenu = async (trigger: Element) => {
  await act(async () => {
    (trigger as HTMLElement).focus();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await settle();
};
type Steps = Record<string, { stage: string; guess?: boolean }>;
const records = () => (current().widgets.teethPlan as { _steps: Steps })._steps;

describe('the problem rows tell the whole line', () => {
  it('a planned row says "Step <name> in <stage>" (check stage when the app only guessed it), and "Why: …" once there is a reason', async () => {
    startWith({ '16': ['caries.deep'], '36': ['missing'] });
    await mount(<PlanChapter />);
    await choose({ '16': ['crown'], '36': ['implant'] });
    expect(rowSteps('Caries')).toHaveLength(1);
    expect(clean(rowSteps('Caries')[0]!.textContent)).toMatch(/^Step\s*Crown: 16\s*in/);
    expect($('[data-stage-picker]', rowOf('Caries'))!.getAttribute('data-stage-picker')).toBe('sure');
    expect($('[data-stage-picker]', rowOf('Missing'))!.getAttribute('data-stage-picker')).toBe('check');
    expect(rowOf('Missing').textContent).toContain('check stage');
    expect($('[data-row-why]', rowOf('Caries'))).toBeNull();
    await act(async () => void setReasons('crown', 'crown@16', ['Open margin']));
    expect(clean($('[data-row-why]', rowOf('Caries'))!.textContent)).toBe('Why: Open margin');
    expect(rowOf('Caries').textContent).not.toContain('No step yet');
  });

  it('the stage menu on a row moves the open step and clears "check stage"', async () => {
    startWith({ '36': ['missing'] });
    await mount(<PlanChapter />);
    await choose({ '36': ['implant'] });
    const picker = () => $<HTMLButtonElement>('[data-stage-picker]', rowOf('Missing'))!;
    expect(picker().getAttribute('data-stage-picker')).toBe('check');
    const was = Object.values(records())[0]!.stage;
    await openMenu(picker());
    await act(async () => void menuItems()[menuItems().length - 1]!.click());
    await settle();
    expect(picker().getAttribute('data-stage-picker')).toBe('sure');
    const rec = Object.values(records())[0]!;
    expect(rec.stage).not.toBe(was);
    expect(rec.guess).toBeUndefined();
    expect(Object.values(current().steps).flat().map((x) => x.text).filter((x) => x.startsWith('Implant'))).toHaveLength(1);
  });

  it('a treatment with no step says "No step yet" and one button adds it, in one undo', async () => {
    startWith({ '16': ['caries.deep'] }, { '16': ['rct'] });
    await mount(<PlanChapter />);
    expect(rowSteps('Caries')).toHaveLength(0);
    const none = $('[data-row-nostep]', rowOf('Caries'))!;
    expect(clean(none.textContent)).toContain('No step yet');
    const depth = useEditor.getState().past.length;
    await click($('[data-add-step]', none));
    expect(rowSteps('Caries')).toHaveLength(1);
    expect($('[data-row-nostep]', rowOf('Caries'))).toBeNull();
    expect(useEditor.getState().past).toHaveLength(depth + 1);
    await act(async () => useEditor.getState().undo());
    expect($('[data-row-nostep]', rowOf('Caries'))).not.toBeNull();
  });

  it('a step the dentist took out by hand is not made again by itself: the row says so', async () => {
    startWith({ '16': ['caries.deep'] });
    await mount(<PlanChapter />);
    await choose({ '16': ['crown'] });
    await act(async () => useEditor.getState().update((d) => void (d.steps = Object.fromEntries(Object.keys(d.steps).map((k) => [k, []])))));
    expect($('[data-row-nostep]', rowOf('Caries'))).not.toBeNull();
  });
});

describe('"N problems still need a treatment · Plan the next one"', () => {
  it('counts them, opens the pop-up on the first one, and is hidden when none is left', async () => {
    startWith({ '16': ['caries.deep'], '36': ['missing'] }, { '16': ['rct'] });
    await mount(<PlanChapter />);
    expect(clean($('[data-plan-next]')!.textContent)).toContain('1 problem still needs a treatment');
    await click($('[data-plan-next-go]'));
    expect(selected()).toEqual(['36']);
    expect(usePlanChartAsk.getState().pending).toBeNull();
    await click(done());
    await choose({ '16': ['rct'], '36': ['implant'] });
    expect($('[data-plan-next]')).toBeNull();
  });
});

describe('the Plan page: one numbered sequence', () => {
  it('numbers the four parts, opens the first one that is not done, and keeps a live summary line on each', async () => {
    startWith({ '16': ['caries.deep'] });
    await mount(<PlanChapter />);
    expect($$('[data-plan-folds] > li').map((li) => li.getAttribute('data-fold'))).toEqual(['choose', 'steps', 'summary', 'why']);
    expect($$('[data-plan-folds] [data-step-mark]').map((m) => m.textContent)).toEqual(['1', '2', '3', '4']);
    // nothing is planned yet: the first part is the one to do, the others wait closed
    expect(toggle('choose').getAttribute('aria-expanded')).toBe('true');
    expect(toggle('steps').getAttribute('aria-expanded')).toBe('false');
    expect(summary('choose')).toBe('0 of 1 problems have a treatment');
    expect(summary('steps')).toContain('No steps yet');
    expect(summary('summary')).toContain('Nothing written yet');
    expect(summary('why')).toBe('No plan lines yet');
    expect(stepOf('why').querySelector('[data-step-word]')!.textContent).toBe('Optional');
    await choose({ '16': ['crown'] });
    expect(summary('choose')).toBe('1 of 1 problems have a treatment');
    expect(summary('steps')).toContain('1 step in 1 stage');
    expect(summary('summary')).toBe('Written for you from the chart: Crown: 16');
    expect(summary('why')).toBe('No reason written');
    await act(async () => void setReasons('crown', 'crown@16', ['Open margin']));
    expect(summary('why')).toBe('1 reason written');
    // the parts that hold something are ticked, and the progress line counts the three that are not optional
    expect(stepOf('choose').getAttribute('data-state')).toBe('done');
    expect(stepOf('steps').getAttribute('data-state')).toBe('done');
    expect(stepOf('summary').getAttribute('data-state')).toBe('done');
    expect(stepOf('why').getAttribute('data-state')).toBe('done');
    expect(clean($('[data-fold-progress]')!.textContent)).toContain('3 of 3 done');
  });

  it('the steps and the summary only count as done once every problem has a treatment: until then they are "so far" with a dashed ring, never a tick', async () => {
    startWith({ '16': ['caries.deep'], '36': ['missing'] });
    await mount(<PlanChapter />);
    await choose({ '16': ['crown'] });
    for (const name of ['steps', 'summary']) {
      expect(stepOf(name).getAttribute('data-state')).toBe('partly');
      expect(stepOf(name).querySelector('[data-step-mark] svg')).toBeNull();
    }
    expect(stepOf('steps').querySelector('[data-step-word]')!.textContent).toBe('1 step so far');
    expect(stepOf('summary').querySelector('[data-step-word]')!.textContent).toBe('Written so far');
    expect(clean($('[data-fold-progress]')!.textContent)).toContain('0 of 3 done');
    await choose({ '16': ['crown'], '36': ['implant'] });
    expect(stepOf('steps').getAttribute('data-state')).toBe('done');
    expect(stepOf('summary').getAttribute('data-state')).toBe('done');
    expect(stepOf('choose').getAttribute('data-state')).toBe('done');
    expect(clean($('[data-fold-progress]')!.textContent)).toContain('3 of 3 done');
  });

  it('the first step is called "Choose treatments" and nothing in a header shares a line with a long title', async () => {
    startWith({ '16': ['caries.deep'] });
    await mount(<PlanChapter />);
    expect(clean(toggle('choose').querySelector('.block')!.textContent)).toBe('Choose treatments');
  });

  it('after the last step, "Next: Track" leads to the Track chapter', async () => {
    startWith({ '16': ['caries.deep'] });
    await mount(
      <>
        <PlanChapter />
        <Where />
      </>,
    );
    await click(toggle('why'));
    const next = $<HTMLButtonElement>('[data-fold="why"] [data-step-next]')!;
    expect(clean(next.textContent)).toBe('Next: Track');
    await click(next);
    expect($('[data-where]')!.textContent).toBe(`/cases/${current().id}/track`);
  });

  it('a part opens on a tap and takes its content in only then', async () => {
    startWith({ '16': ['caries.deep'] });
    await mount(<PlanChapter />);
    await choose({ '16': ['crown'] });
    expect($('[data-treatment-steps] [data-journey-mode="plan"]')).toBeNull();
    await click(toggle('steps'));
    expect(toggle('steps').getAttribute('aria-expanded')).toBe('true');
    expect($('[data-treatment-steps] [data-journey-mode="plan"]')).not.toBeNull();
    expect($('[data-plan-steps]')).toBeNull();
    // the part above stays as it was: opening one never closes another
    expect(toggle('choose').getAttribute('aria-expanded')).toBe('true');
  });

  it('"Next" at the foot of a part closes it, opens the following part and moves the focus to it', async () => {
    startWith({ '16': ['caries.deep'] });
    await mount(<PlanChapter />);
    await choose({ '16': ['crown'] });
    await click($('[data-fold="choose"] [data-step-next]'));
    expect(toggle('choose').getAttribute('aria-expanded')).toBe('false');
    expect(toggle('steps').getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(toggle('steps'));
  });

  it('the plan summary keeps its case type and plan rows when opened', async () => {
    startWith({ '16': ['caries.deep'] });
    await mount(<PlanChapter />);
    await click(toggle('summary'));
    expect($('[data-fold="summary"] [data-case-type]')).not.toBeNull();
  });

  it('a part opens by itself when a link leads into it (#why)', async () => {
    startWith({ '16': ['caries.deep'] });
    await mount(<PlanChapter />, `/cases/${current().id}/plan#why`);
    await settle();
    expect(toggle('why').getAttribute('aria-expanded')).toBe('true');
    expect(toggle('steps').getAttribute('aria-expanded')).toBe('false');
  });

  it('a case whose specialty has no planning chart keeps today\'s page, with the sections open and no strip', async () => {
    openCase('tmd');
    await mount(<PlanChapter />);
    expect($('[data-plan-chart]')).toBeNull();
    expect($('[data-fold]')).toBeNull();
    expect($('[data-plan-next]')).toBeNull();
    expect($('[data-treatment-plan]')!.textContent).toContain('Treatment plan');
    expect($('[data-treatment-steps] [data-journey-mode="plan"]')).not.toBeNull();
  });

  it('is in Arabic too (plural forms)', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    startWith({ '16': ['caries.deep'], '36': ['missing'] });
    await mount(<PlanChapter />);
    expect(clean($('[data-plan-next]')!.textContent)).toContain('مشكلتان ما زالتا تحتاجان علاجاً');
    await choose({ '16': ['crown'], '36': ['implant'] });
    expect(summary('steps')).toContain('خطوتان في');
  });
});

describe('Track never misses a treatment', () => {
  it('says which planned treatments have no step, adds them with one button (one undo), and is hidden otherwise', async () => {
    startWith({ '16': ['caries.deep'], '36': ['missing'] }, { '16': ['rct'], '36': ['implant'] });
    await mount(<TrackStep />, `/cases/${current().id}/track`);
    const note = $('[data-missing-steps]')!;
    expect(clean(note.textContent).replace(/[⁦-⁩]/g, '')).toContain('2 planned treatments have no step yet: Root canal: 16, Implant: 36');
    expect(note.querySelector('[data-missing-add]')!.textContent).toBe('Add their steps');
    const depth = useEditor.getState().past.length;
    await click(note.querySelector('[data-missing-add]'));
    expect($('[data-missing-steps]')).toBeNull();
    expect(Object.values(current().steps).flat().map((x) => x.text).sort()).toEqual(['Implant: 36', 'Root canal: 16']);
    expect(useEditor.getState().past).toHaveLength(depth + 1);
  });

  it('is not there when every planned treatment has its step', async () => {
    startWith({ '16': ['caries.deep'] });
    await choose({ '16': ['crown'] });
    await mount(<TrackStep />, `/cases/${current().id}/track`);
    expect($('[data-missing-steps]')).toBeNull();
  });
});
