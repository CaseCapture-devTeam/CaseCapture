import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { cycleMark, deriveJourney } from '../journey';
import { planStepItems } from '../planSteps';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { toothJourney } from '../toothJourney';
import { closeUserDb, openUserDb } from '@/storage/db';
import { preloadEditors } from '@/features/specialties/widgets/editors';
import { chartOf, current, openCase, planOf, setCycle, writeTool } from '../cycle/cycle.testkit';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { commitPlanChart } from '@/features/specialties/widgets/teeth/planSuggest';
import { CycleBar } from './CycleBar';
import { DiagnoseStep } from './DiagnoseStep';
import { PlanChapter } from './PlanChapter';
import { RecordsPanel } from './RecordsPanel';
import { TrackStep } from './TrackStep';
import { changeStepTeeth } from './journeyActions';

/** The designed screens of the connected flow: the chain, the two halves of Diagnose with their accordion, the Plan chapter's rows and steps, the Track chapter's strip and mouth. */
vi.setConfig({ testTimeout: 20000 });
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  setCycle(true);
  await i18n.changeLanguage('en');
  await openUserDb('chapters-designed-test');
  await preloadEditors();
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
  vi.restoreAllMocks();
});

async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[`/cases/${current().id}/diagnose`]}>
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
const clean = (s: string | null | undefined) => (s ?? '').replace(/[⁦⁩]/g, '').replace(/\s+/g, ' ');
/** The dentist chooses treatments on the planning chart: the chart's own commit (the plan line and the steps are made in the same update). */
const choose = (teeth: Record<string, string[]>) =>
  act(async () =>
    commitPlanChart(planOf(teeth) as never, { lang: 'en', system: 'FDI', specialtyId: current().specialty, tree: BUILTIN_TREE, dentition: 'permanent', auto: { lang: 'en' } }),
  );
/** The folded section of the Plan page, opened. */
const openFold = (name: string) => click($(`[data-fold-toggle="${name}"]`));
const settle = (ms = 60) => act(async () => new Promise((r) => setTimeout(r, ms)));
const until = async (done: () => boolean) => {
  for (let i = 0; i < 80 && !done(); i++) await settle(25);
};
const fakeInput = (el: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

describe('the chain of the three chapters', () => {
  beforeEach(() => {
    openCase('prostho');
    writeTool('teeth', chartOf({ '16': ['caries.deep'], '26': ['caries.deep'], '36': ['missing'] }));
    useEditor.getState().update((d) => {
      d.widgets = { ...d.widgets, teethPlan: planOf({ '16': ['rct'], '26': ['rct'] }) };
      d.steps = { '0': [{ text: 'Root canal', hl: false }, { text: 'Crown', hl: false }] };
    });
  });
  const card = (chapter: string) => $(`[data-chapter="${chapter}"]`)!;

  it('shows three cards with their live numbers and fills the current one', async () => {
    await mount(<CycleBar current="plan" />);
    expect(clean(card('diagnose').textContent)).toContain('2 found');
    expect(clean(card('plan').textContent)).toContain('1 planned');
    expect(clean(card('track').textContent)).toContain('0 of 2 steps');
    expect(card('plan').getAttribute('aria-current')).toBe('step');
    expect(card('plan').className).toContain('bg-accent');
    expect(card('diagnose').className).not.toContain('bg-accent ');
    // never colour alone: the current one is also announced, and every card has its number
    expect($$('[data-chapter]').map((a) => a.textContent!.trim()[0])).toEqual(['1', '2', '3']);
  });

  it('the warning pill (words and an icon) exists only while something is not planned', async () => {
    await mount(<CycleBar current="diagnose" />);
    expect($$('[data-to-plan]')).toHaveLength(1);
    act(() => root?.unmount());
    host?.remove();
    useEditor.getState().update((d) => {
      d.widgets = { ...d.widgets, teethPlan: planOf({ '16': ['rct'], '26': ['rct'], '36': ['implant'] }) };
    });
    await mount(<CycleBar current="diagnose" />);
    expect($('[data-to-plan]')).toBeNull();
  });

  it('is compact on a phone and keeps the key number: the warning replaces "planned", the arrows shrink, nothing is cut off', async () => {
    await mount(<CycleBar current="diagnose" />);
    const plan = card('plan');
    const planned = [...plan.querySelectorAll('[data-chapter-count] > span')].find((s) => s.textContent === '1 planned')!;
    expect(planned.className).toContain('max-sm:hidden'); // on a phone the warning is the key number
    expect(plan.querySelector('[data-to-plan]')?.textContent).toContain('1 to plan');
    expect(card('diagnose').className).toContain('min-h-[3.75rem]'); // the same height whatever the numbers say
    expect(card('track').className).toContain('min-h-[3.75rem]');
    expect(card('plan').className).toContain('min-w-0'); // the three columns are equal and reserved: a number cannot move its neighbour
    expect($('[data-cycle-bar] ol')!.className).toContain('grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)]');
  });

  it('goes to its chapter on a tap', async () => {
    await mount(<CycleBar current="diagnose" />);
    expect(card('track').getAttribute('href')).toBe(`/cases/${current().id}/track`);
  });

  it('turns the arrows round in Arabic and names the numbers in Arabic', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await mount(<CycleBar current="plan" />);
    expect($$('[data-cycle-bar] li[aria-hidden] svg')).toHaveLength(2);
    expect($$('[data-cycle-bar] li[aria-hidden] svg').every((s) => s.getAttribute('class')!.includes('rtl:rotate-180'))).toBe(true);
    expect(clean(card('track').textContent)).toContain('0 من 2 خطوات');
  });
});

describe('Diagnose, two halves', () => {
  beforeEach(() => openCase('prostho'));

  it('is two columns (from the xl width) only when there are records, and one full-width card when there are none', async () => {
    await mount(<DiagnoseStep clinical={<section data-records-probe>Records</section>} />);
    expect($('[data-diagnose-layout]')!.getAttribute('data-diagnose-layout')).toBe('two');
    expect($('[data-diagnose-layout]')!.className).toContain('xl:grid');
    expect($('[data-records-column] [data-records-probe]')).not.toBeNull();
    expect($('[data-diagnosis-column]')!.className).toContain('xl:sticky'); // stays in view while the records scroll
    expect($('[data-jump-chip]')).not.toBeNull();
    act(() => root?.unmount());
    host?.remove();
    await mount(<DiagnoseStep clinical={null} />);
    expect($('[data-diagnose-layout]')!.getAttribute('data-diagnose-layout')).toBe('one');
    expect($('[data-diagnose-layout]')!.className).not.toContain('xl:grid');
    expect($('[data-records-column]')).toBeNull();
    expect($('[data-jump-chip]')).toBeNull();
    expect($('[data-diagnosis]')).not.toBeNull();
  });

  it('the jump chip says how many were found, scrolls to the diagnosis, and sits above the bar (a sticky bottom edge, hidden from the xl width)', async () => {
    writeTool('teeth', chartOf({ '36': ['missing'], '21': ['pulp.necrosis'] }));
    await mount(<DiagnoseStep clinical={<section>Records</section>} />);
    const chip = $<HTMLButtonElement>('[data-jump-chip]')!;
    expect(chip.textContent).toContain('Diagnosis · 2');
    expect(chip.closest('[data-jump-chip-row]')!.className).toContain('sticky');
    expect(chip.closest('[data-jump-chip-row]')!.className).toContain('xl:hidden');
    expect(chip.className).toContain('min-h-11');
    await click(chip);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it('asks nothing of a new case but says where the diagnosis comes from', async () => {
    await mount(<DiagnoseStep clinical={null} />);
    expect($('[data-diagnosis-empty]')?.textContent).toContain('Nothing recorded yet.');
    expect($('[data-first-write]')).toBeNull();
    // the star's explanation lives behind the "?" of the chapter, not under the list
    expect(clean($('[data-diagnosis]')!.textContent)).not.toContain('A star makes');
  });

  it('an older case gets an inviting primary button instead of an empty card', async () => {
    useEditor.setState((s) => ({ c: { ...s.c!, widgets: { teeth: chartOf({ '36': ['missing'] }) } }, past: [], future: [] }));
    await mount(<DiagnoseStep clinical={null} />);
    const first = $('[data-first-write]')!;
    expect(first.querySelector('[data-write-from-records]')?.textContent).toContain('Write it from my records');
    expect($('[data-diagnosis-empty]')).toBeNull();
  });

  it('a star writes through the key findings and the chip stays where it is', async () => {
    writeTool('teeth', chartOf({ '36': ['missing'], '16': ['caries.initial'] }));
    await mount(<DiagnoseStep clinical={null} />);
    const order = () => $$('[data-key-star]').map((b) => b.getAttribute('aria-label'));
    const before = order();
    const star = $$<HTMLButtonElement>('[data-key-star]').find((b) => b.getAttribute('aria-label')!.endsWith('Caries · initial: 16'))!;
    const box = star.closest('li')!;
    await click(star);
    expect(current().findings.map((f) => f.text)).toContain('Caries · initial: 16');
    expect(order()).toEqual(before);
    expect(star.closest('li')).toBe(box); // the same chip element: it did not move or re-mount
    expect(star.className).toContain('size-11');
  });

  it('the grouping by area is ONE folded line, and its columns choose how many fit from the card, not from the page', async () => {
    writeTool('teeth', chartOf({ '36': ['missing'] }));
    await mount(<DiagnoseStep clinical={null} />);
    const fold = $('[data-grouping]')!;
    expect(fold.getAttribute('data-open')).toBe('false');
    expect(clean(fold.textContent)).toContain('Grouping for the files');
    expect(clean($('[data-grouping-summary]')!.textContent)).toBe('Missing / failing teeth 1');
    expect($('#grouping-body')!.hasAttribute('hidden')).toBe(true); // built only while it is open (the shared fold keeps the empty, hidden body so aria-controls always points somewhere)
    expect($('#grouping-body')!.childElementCount).toBe(0);
    await click($('[data-grouping-toggle]'));
    const grid = $('#grouping-body > div > div > div')!;
    expect(grid.parentElement!.className).toContain('@container');
    expect(grid.className).toContain('@[26rem]:grid-cols-2');
  });
});

describe('the Records accordion', () => {
  beforeEach(() => openCase('ortho'));
  const row = (id: string) => $(`[data-record-row="${id}"]`)!;
  const head = (id: string) => row(id).querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  const next = (id: string) => $(`[data-record="${id}"] [data-records-next]`) as HTMLButtonElement | null;
  const nextLabel = (id: string) => clean(next(id)?.textContent);
  const mark = (id: string) => (id === 'teeth' ? $('[data-record="teeth"] [data-step-mark]') : row(id).querySelector('[data-step-mark]'))!;
  const said = (id: string) => clean((id === 'teeth' ? $('[data-record="teeth"] h4') : row(id).querySelector('button[aria-expanded]'))!.querySelector('.sr-only')!.textContent);
  const CEPH = { formatVersion: 1, sna: 86, snb: 78, fma: 33, u1sn: 116, impa: 78, eLower: 2, convexityAngle: -12 };

  it('numbers the steps in the order to work through them, opens the tooth chart and the first tool with nothing filled in, and builds no form for the others', async () => {
    await mount(<RecordsPanel />);
    await until(() => !!$('[data-record-chart]'));
    expect($('[data-records-steps]')!.tagName).toBe('OL');
    expect($$('[data-records-steps] > li').map((li) => li.getAttribute('data-record'))).toEqual(['teeth', 'ceph', 'orthoAnalysis', 'caseComplexity']);
    expect($$('[data-step-mark]').map((m) => m.textContent)).toEqual(['1', '2', '3', '4']);
    expect($('[data-record="teeth"] [data-record-chart]')!.className).toContain('chart-stacked');
    // the chart and the first tool with nothing filled in (the cephalogram) are open; the rest wait
    expect(row('ceph').getAttribute('data-open')).toBe('true');
    for (const id of ['orthoAnalysis', 'caseComplexity']) {
      expect(row(id).getAttribute('data-open')).toBe('false');
      expect(row(id).querySelector('[data-record-result]')?.textContent).toBe('Not filled yet');
      expect(row(id).querySelector('[hidden]')!.childElementCount).toBe(0); // lazy: nothing built yet
      expect(head(id).getAttribute('aria-expanded')).toBe('false');
    }
    // the number is only decoration: the screen reader hears the step, how many there are, and where it stands
    expect(mark('orthoAnalysis').getAttribute('aria-hidden')).toBe('true');
    expect(said('orthoAnalysis')).toBe('Step 3 of 4, not filled yet.');
    expect(said('teeth')).toBe('Step 1 of 4, not filled yet.');
    expect(head('ceph').getAttribute('aria-controls')).toBe(row('ceph').querySelector('[hidden], div[id]')!.id);
  });

  it('shows three states: a tick when a tool holds data of its own, “N from ceph” when it only has values taken from the cephalogram, else “Not filled yet”; and opens the first tool not filled', async () => {
    writeTool('ceph', CEPH);
    await mount(<RecordsPanel />);
    await until(() => !!$('[data-record-chart]'));
    expect(mark('ceph').getAttribute('data-state')).toBe('done');
    expect(mark('ceph').querySelector('svg')).not.toBeNull();
    expect(mark('ceph').textContent).toBe(''); // the tick replaces the number
    expect(said('ceph')).toBe('Step 2 of 4, done.');
    expect(mark('orthoAnalysis').getAttribute('data-state')).toBe('derived');
    expect(mark('orthoAnalysis').textContent).toBe('3');
    expect(clean(row('orthoAnalysis').querySelector('[data-record-result]')!.textContent)).toBe('6 from ceph');
    expect(said('orthoAnalysis')).toBe('Step 3 of 4, filled in from other records.');
    expect(mark('caseComplexity').getAttribute('data-state')).toBe('empty');
    // the first tool without data of its own is the analysis (the cephalogram is filled, so it is closed)
    expect(row('ceph').getAttribute('data-open')).toBe('false');
    expect(row('orthoAnalysis').getAttribute('data-open')).toBe('true');
    // a value the dentist records in the analysis turns it to a tick (with the headline or count of the tool)
    act(() => useEditor.getState().update((d) => void (d.widgets = { ...d.widgets, orthoAnalysis: { formatVersion: 1, overjet: 6 } as never })));
    await settle();
    expect(mark('orthoAnalysis').getAttribute('data-state')).toBe('done');
    expect(clean(row('orthoAnalysis').querySelector('[data-record-result]')!.textContent)).toMatch(/^1 of \d+ filled$/);
  });

  it('opens a row in place, and closing it only hides the form: the same form stays in the page', async () => {
    await mount(<RecordsPanel />);
    const r = row('orthoAnalysis');
    const button = head('orthoAnalysis');
    const panel = document.getElementById(button.getAttribute('aria-controls')!)!;
    await click(button);
    await until(() => !r.querySelector('[data-clinical-loading]') && panel.childElementCount > 0);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hasAttribute('hidden')).toBe(false);
    const form = panel.firstElementChild!;
    expect(form).not.toBeNull();
    await click(button);
    expect(panel.hasAttribute('hidden')).toBe(true);
    expect(panel.firstElementChild).toBe(form); // hidden, never unmounted
    await click(button);
    expect(panel.firstElementChild).toBe(form);
  });

  it('opening or closing a row moves nothing above it: the tapped heading, its number and the rows before it stay as they are', async () => {
    await mount(<RecordsPanel />);
    const button = head('orthoAnalysis');
    const m = mark('orthoAnalysis');
    const before = $$('[data-records-steps] > li');
    const markBox = m.className;
    await click(button);
    await click(button);
    await click(button);
    expect(head('orthoAnalysis')).toBe(button);
    expect(mark('orthoAnalysis')).toBe(m);
    expect(m.className).toBe(markBox); // the same size whatever the state
    expect($$('[data-records-steps] > li')).toEqual(before);
    // the number and the tick fill the same circle, so a tick never changes the heading's width either
    writeTool('ceph', CEPH);
    await settle();
    expect(mark('ceph').className).toContain('size-[26px]'); // a finished step: the tick fills the same circle the number did
    expect(mark('orthoAnalysis').className).toContain('size-[30px]'); // the step to do now is the larger one
  });

  it('“Next” closes this tool, opens the next one, brings its heading into view and moves the focus to it', async () => {
    await mount(<RecordsPanel />);
    expect(nextLabel('ceph')).toBe('Next: Orthodontic analysis');
    expect(nextLabel('teeth')).toBe('Next: Cephalometric analysis');
    expect(next('ceph')!.getAttribute('class')).toContain('w-full'); // a phone: the whole width
    expect(next('ceph')!.getAttribute('class')).toContain('sm:w-auto'); // larger: at the end of the line
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this);
    });
    await click(next('ceph'));
    await until(() => row('orthoAnalysis').getAttribute('data-open') === 'true');
    expect(row('ceph').getAttribute('data-open')).toBe('false');
    expect(row('orthoAnalysis').getAttribute('data-open')).toBe('true');
    expect(document.activeElement).toBe(head('orthoAnalysis'));
    expect(scrolled.some((el) => el.closest('[data-record="orthoAnalysis"]') && el.matches('[data-record-head]'))).toBe(true);
    // the tooth chart stays open (it is the page's own picture); the next one opens
    await click(next('teeth'));
    expect(row('ceph').getAttribute('data-open')).toBe('true');
    expect($('[data-record="teeth"] [data-record-chart]')).not.toBeNull();
  });

  it('every header has the same chevron at the end of its line, whatever its state, the tooth chart too; the chart can be closed like the others', async () => {
    writeTool('ceph', CEPH);
    await mount(<RecordsPanel />);
    await until(() => !!$('[data-record-chart]'));
    for (const id of ['teeth', 'ceph', 'orthoAnalysis', 'caseComplexity']) {
      const header = $<HTMLButtonElement>(`[data-record="${id}"] button[aria-expanded]`)!;
      const chevron = header.querySelector('svg[data-fold-chevron]')!;
      expect(header.lastElementChild).toBe(chevron);
      expect(chevron.getAttribute('class')).toContain('size-5');
    }
    const chart = $<HTMLButtonElement>('[data-record="teeth"] button[aria-expanded]')!;
    expect(chart.getAttribute('aria-expanded')).toBe('true');
    await click(chart);
    expect(chart.getAttribute('aria-expanded')).toBe('false');
    expect($('[data-record="teeth"] [data-record-chart]')).not.toBeNull(); // closed, not taken out of the page
  });

  it('"Next" says the short name of a tool, not its explanation in brackets', async () => {
    writeTool('ceph', CEPH);
    await mount(<RecordsPanel />);
    expect(nextLabel('orthoAnalysis')).toBe('Next: Case complexity');
  });

  it('does not scroll smoothly when the dentist asked for less motion', async () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, onchange: null, dispatchEvent: () => false })) as never;
    await mount(<RecordsPanel />);
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    await click(next('ceph'));
    await until(() => spy.mock.calls.length > 0);
    expect(spy.mock.calls[0]![0]).toMatchObject({ behavior: 'auto' });
  });

  it('the last tool says “Next: Diagnosis” and leads on to the problems', async () => {
    await mount(<DiagnoseStep clinical={<RecordsPanel />} />);
    await until(() => !!$('[data-record-chart]'));
    await click(head('caseComplexity'));
    expect(nextLabel('caseComplexity')).toBe('Next: Diagnosis');
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this);
    });
    await click(next('caseComplexity'));
    expect(row('caseComplexity').getAttribute('data-open')).toBe('false');
    expect(scrolled).toContain($('[data-diagnosis]'));
    expect(document.activeElement).toBe($('#diagnosis-title'));
  });

  it('reads right to left in Arabic, with the arrow turned around', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await mount(<RecordsPanel />);
    await until(() => !!$('[data-record-chart]'));
    expect(nextLabel('ceph')).toBe('التالي: تحليل التقويم');
    expect(next('ceph')!.querySelector('svg')!.getAttribute('class')).toContain('rtl:rotate-180');
    expect(said('orthoAnalysis')).toBe('الخطوة 3 من 4، لم تُملأ بعد.');
    await i18n.changeLanguage('en');
  });

  it('says what a tool holds in a line once it has data', async () => {
    useEditor.getState().update((d) => {
      d.widgets = { ...d.widgets, caseComplexity: { formatVersion: 1 } as never };
    });
    await mount(<RecordsPanel />);
    expect($('[data-records]')!.textContent).toContain('Records');
    expect($$('[data-record-result]').every((r) => !!r.textContent)).toBe(true);
  });
});

describe('the Plan chapter, designed', () => {
  beforeEach(() => {
    openCase('prostho');
    writeTool('teeth', chartOf({ '16': ['caries.deep'], '36': ['missing'], '46': ['implant.failing'] }));
    useEditor.getState().update((d) => {
      d.widgets = { ...d.widgets, teethPlan: planOf({ '16': ['rct'] }) };
      d.problem['1'] = [{ text: 'Bruxism', hl: false }];
    });
  });

  it('lists the tooth problems as rows (badge, problem, treatment, steps), the loose ones quietly, and counts the coverage', async () => {
    await mount(<PlanChapter />);
    const row = (n: string) => $$('[data-problem-row]').find((r) => clean(r.textContent).includes(n))!;
    expect(clean(row('Caries').querySelector('[data-problem-teeth]')!.textContent)).toBe('16');
    // the badge says the teeth: the words do not repeat them
    expect(clean(row('Caries').textContent)).not.toMatch(/deep: 16/);
    expect(row('Caries').querySelector('[data-treatments]')!.textContent).toContain('Root canal');
    expect(row('Missing').getAttribute('data-status')).toBe('none');
    expect(row('Missing').className).toContain('bg-warn-soft');
    expect(row('Missing').querySelector('[data-not-planned] svg')).not.toBeNull(); // an icon too, not colour alone
    expect($('[data-other-problems]')!.textContent).toContain('Bruxism');
    expect(clean($('[data-coverage]')!.textContent)).toContain('1 of 3 problems have a treatment');
    expect($('[data-coverage] [role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('1');
  });

  it('"Choose a treatment" opens the chart and asks for its pop-up, without moving the button', async () => {
    await mount(<PlanChapter />);
    const button = $$<HTMLButtonElement>('[data-plan-it]')[0]!;
    await click(button);
    expect($('[data-plan-chart]')).not.toBeNull();
    expect(button.isConnected).toBe(true);
    expect($$('[data-plan-it]')[0]).toBe(button); // the button stayed where it was: it is still the first one
  });

  it('points back to Diagnose when nothing was found', async () => {
    openCase('prostho');
    await mount(<PlanChapter />);
    const link = $<HTMLAnchorElement>('[data-go-diagnose]')!;
    expect(link.getAttribute('href')).toBe(`/cases/${current().id}/diagnose`);
  });

  it('puts the plan chart beside the problems (two columns from the xl width) and under the chart-stacked rule', async () => {
    await mount(<PlanChapter />);
    expect($('[data-plan-top]')!.className).toContain('xl:grid-cols-2');
    expect($('[data-plan-top] .chart-stacked [data-plan-chart]')).not.toBeNull();
  });

  it('holds the treatment steps as stages with ordered steps that can be added, and nothing to tick', async () => {
    useEditor.getState().update((d) => {
      d.steps = { '0': [{ text: 'Access and cleaning', hl: false }, { text: 'Obturation', hl: false }] };
    });
    await mount(<PlanChapter />);
    const steps = $('[data-treatment-steps]')!;
    expect(steps.textContent).toContain('Treatment steps, in order');
    expect(steps.querySelector('[data-fold-summary]')!.textContent).toContain('2 steps in 1 stage'); // folded to one line
    await openFold('steps');
    const journey = steps.querySelector('[data-journey-mode="plan"]')!;
    const stage = journey.querySelector('[data-stage="p:0"]')!;
    expect(stage.textContent).toContain('Access and cleaning');
    expect(stage.querySelector('[data-stage-count]')!.textContent).toBe('2 steps');
    // plan only: no tick, no done date, no photos, no note
    expect(journey.querySelector('[data-chip-status]')).toBeNull();
    expect(journey.querySelector('[data-done-steps]')).toBeNull();
    expect(journey.querySelector('[data-step-photos]')).toBeNull();
    expect(journey.querySelector('input[type="date"]')).toBeNull();
    // steps can be reordered, renamed and removed
    expect(stage.querySelector('[aria-keyshortcuts]')).not.toBeNull();
    expect(stage.querySelector('button[aria-label^="Remove"]')).not.toBeNull();
    expect(stage.querySelector('button[aria-label^="Edit"]')).not.toBeNull();
    // and added by typing in the field that is always there (no button to open first), which keeps the specialist folded away
    expect(stage.querySelector('[data-chip-add-toggle]')).toBeNull();
    const inputs = stage.querySelectorAll<HTMLInputElement>('input[role="combobox"]');
    expect(inputs).toHaveLength(1); // the specialist field is not open
    const input = inputs[0]!;
    expect(input.placeholder).toBe('Add a step and press Enter');
    await fakeInput(input, 'Final check');
    await act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(current().steps['0']!.map((x) => x.text)).toContain('Final check');
  });

  it('shows the tooth badge of a step and edits its teeth from there', async () => {
    useEditor.getState().update((d) => {
      d.steps = { '0': [{ text: 'Obturation', hl: false }] };
    });
    changeStepTeeth('p:0', 'Obturation', ['16']);
    await mount(<PlanChapter />);
    await openFold('steps');
    const badge = $<HTMLButtonElement>('[data-journey-mode="plan"] [data-step-badge]')!;
    expect(clean(badge.textContent)).toBe('16');
    expect(badge.tagName).toBe('BUTTON');
  });

  it('choosing a treatment makes its step at once: in its stage when that is sure, else in the best guess marked "check stage"; one undo takes all of it back', async () => {
    await mount(<PlanChapter />);
    const depth = useEditor.getState().past.length;
    await choose({ '16': ['rct'], '26': ['crown'], '36': ['implant'], '46': ['rct'] }); // the root canal on 16 was planned before this chapter made steps by itself
    const added = Object.values(current().steps).flat().map((x) => x.text).sort();
    expect(added).toEqual(['Crown: 26', 'Implant: 36', 'Root canal: 46']); // nothing is left to pick up, and what was planned before is not rewritten
    const records = parseToothPlan(current().widgets.teethPlan)._steps!;
    expect(records['crown@26']!.guess).toBeUndefined(); // a crown surely belongs to a prosthodontic stage
    expect(Object.values(records).some((r) => r.guess === true)).toBe(true); // the others are only guessed: "check stage"
    expect($('[data-plan-steps]')).toBeNull(); // the strip "From your plan" is not shown in this chapter
    expect(useEditor.getState().past.length).toBe(depth + 1); // the treatments, their lines and their steps are ONE change
    await act(async () => useEditor.getState().undo());
    expect(Object.values(current().steps).flat()).toEqual([]);
    expect(Object.keys(parseToothPlan(current().widgets.teethPlan).teeth)).toEqual(['16']); // back to what was planned before
  });

  it('a tooth planned later gets its own open step: it never joins a step that is already ticked, so it is not shown as finished', async () => {
    const crowns = (teeth: string[]) => Object.fromEntries(teeth.map((t) => [t, ['crown']]));
    useEditor.getState().update((d) => {
      d.widgets = { ...d.widgets, teethPlan: planOf(crowns(['36', '46'])) };
    });
    const stageId = planStepItems(current(), getSpecialty(current().specialty)).find((x) => x.optionId === 'crown')!.stageId;
    const slot = stageId.slice(2);
    useEditor.getState().update((d) => {
      d.steps = { ...d.steps, [slot]: [{ text: 'Seat the provisional', hl: false }, { text: 'Crown', hl: false }] };
      d.journey = cycleMark(d.journey, stageId, 'Crown', 1);
    });
    changeStepTeeth(stageId, 'Crown', ['36', '46']);
    await mount(<PlanChapter />);
    await choose(crowns(['36', '46', '26']));
    const steps = deriveJourney(current(), getSpecialty(current().specialty)).stages.find((x) => x.id === stageId)!.steps;
    expect(steps.map((x) => [x.text, x.status, x.teeth])).toEqual([
      ['Seat the provisional', 'planned', []],
      ['Crown', 'done', ['46', '36']], // chart order
      ['Crown: 26', 'planned', ['26']],
    ]);
    const states = Object.fromEntries(toothJourney(current(), deriveJourney(current(), getSpecialty(current().specialty))).teeth.map((t) => [t.fdi, t.state]));
    expect(states).toMatchObject({ 26: 'planned', 36: 'done', 46: 'done' });
  });

  it('each time teeth are chosen on the chart they make their own step: area work chosen together is one step, a later tooth is another', async () => {
    const same = (teeth: string[]) => Object.fromEntries(teeth.map((t) => [t, ['scaling']]));
    await mount(<PlanChapter />);
    const texts = () => Object.values(current().steps).flat().map((x) => x.text);
    await choose(same(['44', '45']));
    expect(texts().filter((x) => x.startsWith('Scaling'))).toEqual(['Scaling: 45, 44']);
    await choose(same(['44', '45', '16']));
    expect(texts().filter((x) => x.startsWith('Scaling'))).toEqual(['Scaling: 45, 44', 'Scaling: 16']);
    const steps = deriveJourney(current(), getSpecialty(current().specialty)).stages.flatMap((x) => x.steps).filter((x) => x.text.startsWith('Scaling'));
    expect(steps.map((x) => x.teeth)).toEqual([['45', '44'], ['16']]);
  });

  it('single-tooth work chosen on several teeth at once is offered one step per tooth, each with its own plan line', async () => {
    const crowns = (teeth: string[]) => Object.fromEntries(teeth.map((t) => [t, ['crown']]));
    await mount(<PlanChapter />);
    const texts = () => Object.values(current().steps).flat().map((x) => x.text);
    await choose(crowns(['44', '45']));
    expect(texts().filter((x) => x.startsWith('Crown'))).toEqual(['Crown: 45', 'Crown: 44']);
    const lines = current().plan.flatMap((r) => r.values).filter((v) => v.startsWith('Crown'));
    expect(lines.sort()).toEqual(['Crown: 44', 'Crown: 45']);
  });

  it('Why this plan is folded while empty (tested with the older chapter tests) and the bar is under the title', async () => {
    await mount(<PlanChapter />);
    expect($('[data-chapter-header] [data-cycle-bar]')).not.toBeNull();
    expect($('[data-chapter-header] h2')!.textContent).toBe('Plan');
    // no sentence under the title: the guidance is behind the "?"
    expect($('[data-chapter-header] p')).toBeNull();
    expect($('[data-chapter-header] [data-chapter-help="plan"]')).not.toBeNull();
  });
});

describe('the Guide button of each chapter', () => {
  beforeEach(() => openCase('prostho'));
  it.each([
    ['diagnose', () => <DiagnoseStep clinical={null} />, 5, 'Guide: Diagnose'],
    ['plan', () => <PlanChapter />, 5, 'Guide: Plan'],
    ['track', () => <TrackStep />, 4, 'Guide: Track'],
  ] as const)('%s: one 44 px Guide button opens a few short points, and no sentence is printed under the title', async (chapter, node, lines, name) => {
    await mount(node());
    const help = $<HTMLButtonElement>(`[data-chapter-header] [data-chapter-help="${chapter}"]`)!;
    expect(help.getAttribute('aria-label')).toBe(name);
    expect(help.getAttribute('aria-haspopup')).toBe('dialog');
    expect(help.className).toContain('h-11');
    expect($('[data-chapter-header] h2 + p')).toBeNull();
    await click(help);
    const items = [...document.querySelectorAll('[data-guide-points] li')];
    expect(items).toHaveLength(lines);
    for (const li of items) expect((li.textContent ?? '').trim().split(/\s+/).length).toBeLessThanOrEqual(12);
  });
});

describe('the Track chapter, designed', () => {
  beforeEach(() => {
    openCase('prostho');
    writeTool('teeth', chartOf({ '16': ['caries.deep'], '36': ['caries.deep'] }));
    useEditor.getState().update((d) => {
      d.widgets = { ...d.widgets, teethPlan: planOf({ '16': ['rct'], '36': ['rct'] }) };
      d.steps = { '0': [{ text: 'Access', hl: false }, { text: 'Obturation', hl: false }, { text: 'Crown', hl: false }] };
    });
    changeStepTeeth('p:0', 'Access', ['16']);
    changeStepTeeth('p:0', 'Obturation', ['16']);
    changeStepTeeth('p:0', 'Crown', ['36']);
  });

  it('puts the next step first with one button, the bar of all steps, and the stages as rows with their tick', async () => {
    await mount(<TrackStep />);
    expect(clean($('[data-next-line]')!.textContent)).toBe('Access · tooth 16');
    expect($('[data-mark-done]')!.textContent).toContain('Mark done');
    expect(clean($('[data-steps-bar]')!.textContent)).toContain('0 of 3 steps');
    const stage = $('[data-stage="p:0"]')!;
    expect(stage.querySelectorAll('[data-chip-status]')).toHaveLength(3);
    expect(stage.querySelector('[data-step-photos]')).toBeNull(); // the block is gone: every step has its own camera
    expect(stage.querySelectorAll('[data-step-camera]')).toHaveLength(3);
    expect($('[data-journey-mode="track"] [data-chip-add-toggle]')).toBeNull();
    expect(stage.querySelector('input[role="combobox"]')).not.toBeNull(); // the add field is always there
    expect($$('[data-journey-mode="track"] button').some((b) => b.textContent === 'Patient’s page' || /page/i.test(b.textContent ?? ''))).toBe(true);
  });

  it('does not say the tooth twice when the step is already called by its teeth', async () => {
    useEditor.getState().update((d) => {
      d.steps = { '0': [{ text: 'Extraction: 16', hl: false }, { text: 'Crown', hl: false }] };
    });
    changeStepTeeth('p:0', 'Extraction: 16', ['16']);
    changeStepTeeth('p:0', 'Crown', ['36']);
    await mount(<TrackStep />);
    expect(clean($('[data-next-line]')!.textContent)).toBe('Extraction: 16');
  });

  it('says "Full mouth" for a step on all the teeth: in the Next line (not twice when the name says it) and on the badge, never tooth by tooth', async () => {
    const mouth = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];
    useEditor.getState().update((d) => {
      d.steps = { '0': [{ text: 'Whitening', hl: false }, { text: 'Crown: full mouth', hl: false }] };
    });
    changeStepTeeth('p:0', 'Whitening', mouth);
    changeStepTeeth('p:0', 'Crown: full mouth', mouth);
    await mount(<TrackStep />);
    // a step that only has the teeth linked: the Next line says the group, not 32 numbers
    expect(clean($('[data-next-line]')!.textContent)).toBe('Whitening · Full mouth');
    expect($$('[data-step-badge]').map((b) => clean(b.textContent))).toEqual(['Full mouth', 'Full mouth']);
    // a step that is called by the group already: nothing is added to its name
    await click($('[data-mark-done]'));
    expect(clean($('[data-next-line]')!.textContent)).toBe('Crown: full mouth');
  });

  it('keeps the rows calm: no pencil, no cross and no drag handles; steps are held and dragged, and everything else a step can do is behind its one menu', async () => {
    await mount(<TrackStep />);
    const journey = $('[data-journey-mode="track"]')!;
    // the same hold-and-drag (and Alt+Arrow) as in Plan, with its hint line
    expect(journey.querySelector('[aria-keyshortcuts]')).not.toBeNull();
    expect(journey.querySelector('button[aria-label^="Remove"]')).toBeNull();
    expect(journey.querySelector('button[aria-label^="Edit"]')).toBeNull();
    expect(journey.textContent).toContain('Hold a step and drag it to change the order');
    expect(journey.querySelectorAll('[data-stage="p:0"] [data-chip-menu]')).toHaveLength(3);
    expect(journey.querySelector('[data-stage="p:0"] [aria-label="Stage options"]')).not.toBeNull();
  });

  it('"Mark done" ticks the next step and moves on; the strip and the button keep their place', async () => {
    await mount(<TrackStep />);
    const strip = $('[data-next-strip]')!;
    const button = $<HTMLButtonElement>('[data-mark-done]')!;
    await click(button);
    expect(current().journey?.marks?.['p:0|access']).toBeDefined();
    expect(clean($('[data-next-line]')!.textContent)).toBe('Obturation · tooth 16');
    expect(clean($('[data-steps-bar]')!.textContent)).toContain('1 of 3 steps');
    expect($('[data-next-strip]')).toBe(strip);
    expect($('[data-mark-done]')).toBe(button);
    // a second quick tap does not tick the step after it
    expect(button.disabled).toBe(true);
    await click(button);
    expect(Object.keys(current().journey!.marks!)).toHaveLength(1);
    // the finished step shows its date (a quiet button over the real date input)
    const done = $('[data-stage="p:0"] [data-chip-status="done"]')!;
    expect(done.closest('li')!.querySelector('input[type="date"]')).not.toBeNull();
  });

  it('shows the mouth with its count, a tick on a finished tooth and a dot on one in progress, and lists them', async () => {
    await mount(<TrackStep />);
    await until(() => !!$('[data-progress-mouth]'));
    expect($('[data-progress-mouth] h3')!.textContent).toBe('Progress in the mouth');
    // nothing is ticked yet: both teeth are only planned, even the one whose step is next
    expect($('[data-progress-count]')!.textContent).toBe('0 of 2 teeth finished');
    expect($('[data-progress-group="planned"]')!.textContent).toContain('16');
    expect($('[data-progress-group="planned"]')!.textContent).toContain('36');
    // one of tooth 16's two steps ticked: now it is in progress and carries the dot
    await click($('[data-mark-done]'));
    await settle(800);
    expect($('[data-progress-count]')!.textContent).toBe('0 of 2 teeth finished · 1 in progress');
    expect($('[data-progress-group="now"]')!.textContent).toContain('16');
    // its second step ticked: 16 gets the tick; the crown on 36 is next but nothing was done on it, so it stays planned
    await click($('[data-mark-done]'));
    expect($('[data-progress-count]')!.textContent).toBe('1 of 2 teeth finished');
    expect($('[data-progress-group="done"]')!.textContent).toContain('16');
    expect($('[data-progress-group="planned"]')!.textContent).toContain('36');
    expect($('[data-progress-legend]')).not.toBeNull();
  });

  it('says where the steps come from when there are none, and keeps the strip the same size', async () => {
    openCase('prostho');
    await mount(<TrackStep />);
    expect($('[data-next-line]')!.textContent).toContain('No steps yet');
    expect($('[data-mark-done]')!.className).toContain('invisible'); // its place is kept
    expect($('[data-next-strip]')!.className).toContain('min-h-[4.5rem]');
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await mount(<TrackStep />);
    expect($('[data-chapter-header] h2')!.textContent).toBe('المتابعة');
    expect($('[data-mark-done]')!.textContent).toContain('تم الإنجاز');
    expect($('[data-steps-bar]')!.textContent).toContain('0 من 3 خطوات');
  });
});
