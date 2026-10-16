import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { useEditor } from '@/app/stores';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { preloadEditors } from '@/features/specialties/widgets/editors';
import { ToothPlanChart } from '@/features/specialties/widgets/ToothPlanChart';
import { askPlanChart, usePlanChartAsk, type PlanChartAsk } from '@/features/specialties/widgets/teeth/planChartAsk';
import { chartOf, current, openCase, planOf, setCycle, writeTool } from '../cycle/cycle.testkit';
import { useToothOptions } from '@/features/specialties/widgets/teeth/mine.store';
import { setWhole } from '@/features/specialties/widgets/toothOptionsConfig';
import { PlanChapter } from './PlanChapter';
import { chooseMotion } from '@/features/motion/testkit';

vi.setConfig({ testTimeout: 30000 });
let root: Root | null = null;
let host: HTMLElement | null = null;

const MOUTH = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];
const UPPER = MOUTH.slice(0, 16);
const LOWER = MOUTH.slice(16);

const setMedia = (wide: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: wide && q.includes('min-width'), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
};

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await openUserDb('plan-chapter-ask-test');
  await preloadEditors(['teethPlan']);
}, 120_000);
afterAll(() => deleteUserDb('plan-chapter-ask-test'));
beforeEach(async () => {
  setCycle(true);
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
  useToothOptions.getState().clear();
});

async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[`/cases/${current().id}/plan`]}>
        <Routes>
          <Route path="/cases/:id/:step?" element={node} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}
/** The chart's code is preloaded: let the effects settle (the chart draws, takes the request, opens its pop-up). */
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 40))));
const $ = <T extends Element = HTMLElement>(sel: string, within: ParentNode = document) => within.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string, within: ParentNode = document) => [...within.querySelectorAll<T>(sel)];
const clean = (s: string | null | undefined) => (s ?? '').replace(/[⁦⁩]/g, '');
const rowOf = (needle: string) => $$('[data-problem-row]').find((r) => clean(r.textContent).includes(needle))!;
const planIt = (needle: string) => rowOf(needle).querySelector<HTMLButtonElement>('[data-plan-it]')!;
const badge = (needle: string) => rowOf(needle).querySelector<HTMLElement>('[data-problem-teeth]')!;
const click = async (el: Element | null | undefined) => {
  await act(async () => void (el as HTMLElement | undefined)?.click());
  await settle();
};
const heading = () => ($('[data-tooth-popup] h2') ?? $('[role="dialog"] h2'))?.textContent ?? null;
const selected = () => $$<SVGGElement>('[data-fdi]').filter((g) => g.getAttribute('aria-pressed') === 'true').map((g) => g.dataset.fdi!);
const done = () => ($('[data-popup-done]') as HTMLButtonElement | null)!;
const sorted = (l: string[]) => [...l].sort();

const startWith = (teeth: Record<string, string[]>, planned: Record<string, string[]> | null = null) => {
  openCase('prostho');
  writeTool('teeth', chartOf(teeth));
  if (planned) {
    useEditor.getState().update((d) => {
      d.widgets = { ...d.widgets, teethPlan: planOf(planned) };
    });
  }
};
const allWith = (status: string, teeth: string[] = MOUTH) => Object.fromEntries(teeth.map((f) => [f, [status]]));

describe('"Choose a treatment" opens the planning chart\'s pop-up on the problem\'s teeth', () => {
  it('a full-mouth problem reads "Full mouth", and the pop-up opens with every tooth selected and says Full mouth (the chart was folded away)', async () => {
    startWith(allWith('wear'));
    await mount(<PlanChapter />);
    expect($('[data-plan-chart="collapsed"]')).not.toBeNull();
    expect(clean(badge('Wear').textContent)).toBe('Full mouth');
    expect(clean(rowOf('Wear').textContent)).not.toMatch(/18, 17/);
    expect(clean(rowOf('Wear').querySelector('[data-not-planned]')!.textContent)).toBe('Not planned yet');
    await click(planIt('Wear'));
    expect($('[data-plan-chart="open"]')).not.toBeNull(); // unfolded by the request
    expect(usePlanChartAsk.getState().pending).toBeNull(); // taken
    expect(heading()).toBe('Full mouth');
    expect(sorted(selected())).toEqual(sorted(MOUTH));
    expect($('[data-tooth-popup]')).not.toBeNull(); // a popover from 1024 px
    expect($('[data-tooth-popup] [data-chart-panel]')).not.toBeNull(); // the usual panel, with its search
  });

  it('shows the usual suggestions of the pop-up for those teeth (what the findings lead to)', async () => {
    startWith({ '36': ['missing'], '46': ['missing'] });
    await mount(<PlanChapter />);
    await click(planIt('Missing'));
    expect(heading()).toBe('2 teeth: 46, 36');
    expect(sorted(selected())).toEqual(['36', '46']);
    expect($('[data-block="suggested"]')?.textContent ?? '').toMatch(/Implant/);
  });

  it('the tooth pop-up browses the SAME catalogue as the problem pop-up (same tiles, same counts; Orthodontics = tooth moves + the whole-mouth groups), and a whole-mouth treatment chosen here is written for the whole mouth and answers the problem', async () => {
    startWith({ '36': ['missing'], '46': ['missing'] });
    useToothOptions.getState().edit((m, at) => setWhole(m, { id: 'u_aaaa1111', label: { en: 'Habit breaker', ar: 'Habit breaker' }, row: 'Appliance' }, at));
    await mount(<PlanChapter />);
    expect(clean(rowOf('Missing').querySelector('[data-not-planned]')!.textContent)).toBe('Not planned yet');
    await click(planIt('Missing'));
    await click($('[data-browse]'));
    const counts = Object.fromEntries($$('[data-group-tile]').map((g) => [g.getAttribute('data-group-tile'), Number(/(\d+)/.exec(g.getAttribute('aria-label') ?? '')?.[1])]));
    expect(counts).toEqual({ ortho: 15, prostho: 7, resto: 5, endo: 3, perio: 3, implant: 1, surgery: 4, pedo: 3, other: 3 }); // Other = Observe, Other (note) and his own treatment
    // his own whole-mouth treatments (made in a problem pop-up) are listed here too, in "My own"
    await click($('[data-group-tile="other"]'));
    expect(clean($('[data-block="own"]')!.textContent)).toContain('Habit breaker');
    await click($('[data-level-first]'));
    await click($('[data-group-tile="ortho"]'));
    expect($$('[data-option]').map((b) => b.getAttribute('data-option'))).toEqual(['orthoMove', 'mAppliance', 'mExtraction', 'mSpace', 'mAnchorage', 'mExpansion', 'mGrowth', 'mVertical', 'mMechanics', 'mHabits', 'mImpacted', 'mSurgery', 'mFinishing', 'mRetention', 'mAligner']);
    await click($('[data-option="mRetention"]'));
    await click($('[data-option="mRetention.hawley"]'));
    // written for the whole mouth: its plan line, no mark on any tooth, and the problem counts it as answered
    expect(current().plan.find((r) => r.label === 'Retention')!.values).toEqual(['Hawley retainer']);
    expect(Object.keys((current().widgets as { teethPlan?: { teeth: object } }).teethPlan?.teeth ?? {})).toHaveLength(0);
    expect(Object.values(current().problemPlans ?? {}).flatMap((p) => p.items.map((i) => i.value))).toEqual(['Hawley retainer']);
    // back on the first screen the pop-up shows it as chosen for this problem
    for (let i = 0; i < 3; i++) await click($('[data-level-first]'));
    expect($('[data-block="held"]')!.textContent).toContain('Hawley');
    await click(done());
    expect(rowOf('Missing').getAttribute('data-status')).toBe('planned');
  });

  it('a problem that is no group opens on exactly its unplanned teeth', async () => {
    startWith({ '16': ['caries.deep'], '26': ['caries.deep'], '36': ['caries.deep'] }, { '16': ['rct'] });
    await mount(<PlanChapter />);
    expect(rowOf('Caries').getAttribute('data-status')).toBe('partly');
    await click(planIt('Caries'));
    expect(sorted(selected())).toEqual(['26', '36']);
    expect(heading()).toBe('2 teeth: 26, 36');
  });

  it('a group problem that is only partly planned selects ALL its teeth (the heading says Full mouth)', async () => {
    startWith(allWith('wear'), { '16': ['crown'] });
    await mount(<PlanChapter />);
    expect(rowOf('Wear').getAttribute('data-status')).toBe('partly');
    await click(planIt('Wear'));
    expect(sorted(selected())).toEqual(sorted(MOUTH));
    expect(heading()).toBe('Full mouth');
  });

  it('on a phone or tablet it is the bottom sheet, with the same teeth', async () => {
    setMedia(false);
    startWith(allWith('wear', UPPER));
    await mount(<PlanChapter />);
    expect(clean(badge('Wear').textContent)).toBe('Upper arch');
    await click(planIt('Wear'));
    expect($('[role="dialog"]')).not.toBeNull();
    expect($('[data-tooth-popup]')).toBeNull();
    expect(heading()).toBe('Upper arch');
    expect(sorted(selected())).toEqual(sorted(UPPER));
  });

  it('asking again for the same teeth opens the pop-up again after it was closed', async () => {
    startWith(allWith('wear'));
    await mount(<PlanChapter />);
    await click(planIt('Wear'));
    await click(done());
    expect($('[data-tooth-popup]')).toBeNull();
    await click(planIt('Wear'));
    expect(heading()).toBe('Full mouth');
  });

  it('the row updates live after choosing, and nothing else in the row moves: the badge stays', async () => {
    startWith({ '36': ['missing'] });
    await mount(<PlanChapter />);
    const before = badge('Missing');
    await click(planIt('Missing'));
    const implant = $<HTMLElement>('[data-block="suggested"] [data-plan-item="implant"]') ?? $$<HTMLElement>('[data-plan-item="implant"]')[0];
    expect(implant).toBeTruthy();
    await click(implant);
    expect(rowOf('Missing').getAttribute('data-status')).toBe('planned');
    expect(rowOf('Missing').querySelector('[data-plan-it]')).toBeNull();
    expect(rowOf('Missing').querySelector('[data-treatments]')!.textContent).toContain('Implant');
    expect(badge('Missing')).toBe(before);
  });
});

describe('the tooth badge of every row', () => {
  it('is a button named "Plan teeth …" that opens the pop-up on the row\'s teeth, also for a problem that is already planned', async () => {
    startWith({ '16': ['caries.deep'], '26': ['caries.deep'], '36': ['missing'] }, { '16': ['rct'], '26': ['rct'] });
    await mount(<PlanChapter />);
    const b = badge('Caries');
    expect(b.tagName).toBe('BUTTON');
    expect(b.getAttribute('aria-label')).toBe('Plan teeth 16, 26');
    expect(badge('Missing').getAttribute('aria-label')).toBe('Plan tooth 36');
    expect(rowOf('Caries').getAttribute('data-status')).toBe('planned');
    await click(b);
    expect(sorted(selected())).toEqual(['16', '26']);
    expect(heading()).toBe('2 teeth: 16, 26');
    // what is planned shows as held in the pop-up, so it can be changed in one tap
    expect($('[data-tooth-popup]')!.textContent).toContain('Root canal');
  });

  it('is named by the group words for a group, and is 44 px high on a touch screen', async () => {
    startWith(allWith('wear', LOWER));
    await mount(<PlanChapter />);
    expect(badge('Wear').getAttribute('aria-label')).toBe('Plan: Lower arch');
    expect(badge('Wear').className).toContain('pointer-coarse:min-h-11');
    expect(planIt('Wear').className).toContain('min-h-11');
    await click(badge('Wear'));
    expect(heading()).toBe('Lower arch');
  });

});

describe('where the keyboard goes when the pop-up closes', () => {
  it('back to the "Choose a treatment" button that opened it', async () => {
    startWith(allWith('wear'));
    await mount(<PlanChapter />);
    const button = planIt('Wear');
    button.focus();
    await click(button);
    expect(heading()).toBe('Full mouth');
    await click(done());
    expect($('[data-tooth-popup]')).toBeNull();
    expect(document.activeElement).toBe(planIt('Wear'));
  });

  it('back to the row\'s badge once the problem is planned and its button is gone', async () => {
    startWith({ '36': ['missing'] });
    await mount(<PlanChapter />);
    await click(planIt('Missing'));
    await click($$<HTMLElement>('[data-plan-item="implant"]')[0]);
    expect(rowOf('Missing').querySelector('[data-plan-it]')).toBeNull();
    await click(done());
    expect(document.activeElement).toBe(badge('Missing'));
  });

  it('after a tap on a tooth of the chart itself it goes back to that tooth, as before', async () => {
    startWith(allWith('wear'));
    await mount(<PlanChapter />);
    await click(planIt('Wear'));
    const tooth = $<SVGGElement>('[data-fdi="26"]')!;
    await act(async () => void tooth.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
    await settle();
    expect(heading()).toContain('Tooth 26');
    await click(done());
    expect(document.activeElement).toBe($('[data-fdi="26"]'));
  });
});

describe('the page scrolls only when the chart is out of view', () => {
  const box = (top: number, bottom: number) =>
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-tooth-chart') ? ({ top, bottom, height: bottom - top, left: 0, right: 400, width: 400, x: 0, y: top, toJSON: () => ({}) } as DOMRect) : new DOMRect();
    });

  it('scrolls the chart into the middle when it is below the screen, smoothly', async () => {
    startWith(allWith('wear'));
    await mount(<PlanChapter />);
    box(2000, 2400);
    await click(planIt('Wear'));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
  });

  it('does not scroll when the chart is already in view', async () => {
    startWith(allWith('wear'));
    await mount(<PlanChapter />);
    box(100, 500);
    await click(planIt('Wear'));
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it('does not animate only when Motion is set to Off', async () => {
    startWith(allWith('wear'));
    await mount(<PlanChapter />);
    box(2000, 2400);
    const was = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes('min-width'), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
    chooseMotion('off');
    await click(planIt('Wear'));
    chooseMotion('auto');
    window.matchMedia = was;
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' });
  });

  it('never scrolls under a bottom sheet (phone, tablet)', async () => {
    setMedia(false);
    startWith(allWith('wear'));
    await mount(<PlanChapter />);
    box(2000, 2400);
    await click(planIt('Wear'));
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });
});

describe('a chart that belongs to a host (the team page) never takes the request', () => {
  it('leaves the request pending and opens nothing', async () => {
    openCase('prostho');
    const hostInfo = { system: 'FDI', dentition: 'permanent', lang: 'en', widgets: { teeth: chartOf(allWith('wear')) } } as const;
    await act(async () => {
      host = document.createElement('div');
      document.body.appendChild(host);
      root = createRoot(host);
      root.render(<ToothPlanChart value={undefined} onChange={() => undefined} specialty="prostho" host={hostInfo} />);
    });
    await settle();
    expect($$('[data-fdi]')).toHaveLength(32);
    askPlanChart(['16', '26'], { rowId: 'x' });
    await settle();
    expect(usePlanChartAsk.getState().pending).toMatchObject({ teeth: ['16', '26'] });
    expect($('[data-tooth-popup]')).toBeNull();
    expect(selected()).toEqual([]);
  });
});

describe('a request is addressed to one chart', () => {
  const mountHosted = async () => {
    openCase('prostho');
    const hostInfo = { system: 'FDI', dentition: 'permanent', lang: 'en', widgets: { teeth: chartOf(allWith('wear')) } } as const;
    await act(async () => {
      host = document.createElement('div');
      document.body.appendChild(host);
      root = createRoot(host);
      root.render(<ToothPlanChart value={undefined} onChange={() => undefined} specialty="prostho" host={hostInfo} />);
    });
    await settle();
  };
  const pendingAsk = (over: Partial<PlanChartAsk> = {}): PlanChartAsk => ({ id: 9001, teeth: ['16', '26'], keyboard: false, target: 'editor', ...over });

  it("the editor's chart leaves a request for the team page alone: it stays pending, nothing opens, the chart stays folded", async () => {
    startWith(allWith('wear'));
    await mount(<PlanChapter />);
    askPlanChart(['16', '26'], { rowId: 'x', target: 'team' });
    await settle();
    expect(usePlanChartAsk.getState().pending).toMatchObject({ target: 'team', teeth: ['16', '26'] });
    expect($('[data-tooth-popup]')).toBeNull();
    expect($('[data-plan-chart="collapsed"]')).not.toBeNull();
  });

  it("the chart of a host (the team page) takes a request for the team page and opens its pop-up on those teeth", async () => {
    await mountHosted();
    askPlanChart(['16', '26'], { rowId: 'x', target: 'team' });
    await settle();
    expect(usePlanChartAsk.getState().pending).toBeNull();
    expect($('[data-tooth-popup]')).not.toBeNull();
    expect(sorted(selected())).toEqual(['16', '26']);
  });

  it("the chart of a host leaves a request for the editor alone", async () => {
    await mountHosted();
    askPlanChart(['16', '26'], { rowId: 'x', target: 'editor' });
    await settle();
    expect(usePlanChartAsk.getState().pending).toMatchObject({ target: 'editor' });
    expect($('[data-tooth-popup]')).toBeNull();
  });

  it("a request made BEFORE the editor was there (the lead's button on the team page) opens the pop-up as soon as the chart is drawn", async () => {
    startWith(allWith('wear'));
    askPlanChart(MOUTH, { rowId: 'x', target: 'editor', caseId: current().id, ttl: 15_000 });
    await mount(<PlanChapter />);
    expect(usePlanChartAsk.getState().pending).toBeNull();
    expect($('[data-plan-chart="open"]')).not.toBeNull();
    expect(heading()).toBe('Full mouth');
    expect(sorted(selected())).toEqual(sorted(MOUTH));
  });

  it("a request that ran out, or names another case, is dropped without opening anything", async () => {
    startWith(allWith('wear'));
    usePlanChartAsk.setState({ pending: pendingAsk({ expires: Date.now() - 1 }) });
    await mount(<PlanChapter />);
    expect(usePlanChartAsk.getState().pending).toBeNull();
    expect($('[data-tooth-popup]')).toBeNull();
    act(() => root?.unmount());
    host?.remove();
    root = host = null;
    usePlanChartAsk.setState({ pending: pendingAsk({ caseId: 'another-case' }) });
    await mount(<PlanChapter />);
    expect(usePlanChartAsk.getState().pending).toBeNull();
    expect($('[data-tooth-popup]')).toBeNull();
  });

  it('leaving the chapter takes back a request for the editor, but never one for the team page', async () => {
    startWith(allWith('wear'));
    await mount(<PlanChapter />);
    usePlanChartAsk.setState({ pending: pendingAsk({ target: 'team' }) });
    act(() => root?.unmount());
    host?.remove();
    root = host = null;
    expect(usePlanChartAsk.getState().pending).toMatchObject({ target: 'team' });
  });
});

describe('the words of the rows (English and Arabic)', () => {
  it('a long list that is no group is short on the screen and whole for assistive technology', async () => {
    startWith(allWith('wear'), { '16': ['crown'], '26': ['crown'], '36': ['crown'] });
    await mount(<PlanChapter />);
    const warning = rowOf('Wear').querySelector('[data-not-planned]')!;
    expect(clean(warning.textContent)).toContain('29 teeth are not planned yet');
    expect(warning.getAttribute('title')).toContain('18, 17, 15');
    expect(warning.querySelector('.sr-only')!.textContent).toContain('48');
    expect(clean(badge('Wear').textContent)).toBe('Full mouth');
  });

  it('a group of unplanned teeth reads as the group, a short list as numbers', async () => {
    startWith(allWith('wear'), allWith('crown', LOWER));
    await mount(<PlanChapter />);
    expect(clean(rowOf('Wear').querySelector('[data-not-planned]')!.textContent)).toBe('Upper arch is not planned yet');
  });

  it('speaks Arabic with the right plural forms', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    startWith(allWith('wear'), { '16': ['crown'], '26': ['crown'], '36': ['crown'] });
    useEditor.getState().update((d) => {
      d.output = { ...d.output, lang: 'ar' };
    });
    await mount(<PlanChapter />);
    const r = $$('[data-problem-row]')[0]!;
    expect(clean(r.querySelector('[data-not-planned]')!.textContent)).toContain('29 سنًا لم تُخطَّط بعد');
    expect(clean(r.querySelector('[data-problem-teeth]')!.textContent)).toBe('الفم كامل');
    expect(r.querySelector('[data-problem-teeth]')!.getAttribute('aria-label')).toBe('خطّط: الفم كامل');
    await click(r.querySelector('[data-plan-it]'));
    expect(heading()).toBe('الفم كامل');
  });
});

describe('each problem waits for its own treatment', () => {
  /** Calculus on the whole mouth, a surface stain on 11 and 21 (two problems on the same teeth). */
  const twoProblems = () => {
    const teeth: Record<string, string[]> = Object.fromEntries(MOUTH.map((f) => [f, ['periodontal.calculus']]));
    teeth['11'] = ['periodontal.calculus', 'discoloured.stain'];
    teeth['21'] = ['periodontal.calculus', 'discoloured.stain'];
    startWith(teeth);
  };
  const plan = () => (current().widgets?.teethPlan ?? {}) as { _for?: Record<string, string[]> };

  it('a treatment chosen from the calculus row is its treatment only: the stain row stays open, offers it, and the page counts 1 of 2', async () => {
    twoProblems();
    await mount(<PlanChapter />);
    await click(planIt('Calculus'));
    await click($('[data-plan-item="scaling"]'));
    expect(plan()._for).toEqual({ 'periodontal.calculus': ['scaling'] });
    expect(rowOf('Calculus').getAttribute('data-status')).toBe('planned');
    const stain = rowOf('Stains');
    expect(stain.getAttribute('data-status')).toBe('none');
    expect(stain.querySelector('[data-plan-it]')).not.toBeNull();
    expect(stain.querySelector('[data-treatments]')).toBeNull();
    expect(stain.querySelector('[data-also-treats="scaling"]')).not.toBeNull();
    expect(clean($('[data-coverage]')!.textContent)).toContain('1 of 2');
  });

  it('"also treats this" plans the stain with Scaling too, in one undoable step', async () => {
    twoProblems();
    await mount(<PlanChapter />);
    await click(planIt('Calculus'));
    await click($('[data-plan-item="scaling"]'));
    await click(done());
    const before = useEditor.getState().past.length;
    await click(rowOf('Stains').querySelector('[data-also-treats="scaling"]'));
    expect(useEditor.getState().past.length).toBe(before + 1);
    expect(plan()._for).toEqual({ 'periodontal.calculus': ['scaling'], 'discoloured.stain': ['scaling'] });
    expect(rowOf('Stains').getAttribute('data-status')).toBe('planned');
    expect(rowOf('Stains').querySelector('[data-treatments]')!.textContent).toContain('Scaling');
    expect(rowOf('Stains').querySelector('[data-also-treats]')).toBeNull();
    expect(clean($('[data-coverage]')!.textContent)).toContain('2 of 2');
  });

  it('taking the treatment off its last tooth forgets the link', async () => {
    twoProblems();
    await mount(<PlanChapter />);
    await click(planIt('Calculus'));
    await click($('[data-plan-item="scaling"]'));
    await click($('[data-plan-item="scaling"]')); // every selected tooth has it: off
    expect(plan()._for).toBeUndefined();
    expect(rowOf('Calculus').getAttribute('data-status')).toBe('none');
  });
});
