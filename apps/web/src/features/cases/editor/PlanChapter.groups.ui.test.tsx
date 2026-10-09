import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { preloadEditors } from '@/features/specialties/widgets/editors';
import { usePlanChartAsk } from '@/features/specialties/widgets/teeth/planChartAsk';
import { commitPlanChart } from '@/features/specialties/widgets/teeth/planSuggest';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { ToastHost } from '@/ui/overlays';
import { chartOf, current, openCase, planOf, resetPlanFold, setCycle, writeTool } from '../cycle/cycle.testkit';
import { deriveJourney } from '../journey';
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
  await openUserDb('plan-chapter-groups-test');
  await preloadEditors(['teethPlan']);
}, 120_000);
afterAll(() => deleteUserDb('plan-chapter-groups-test'));
beforeEach(async () => {
  setCycle(true);
  resetPlanFold();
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

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 40))));
async function mount(node: React.ReactNode, entry = `/cases/${current().id}/plan`) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route
            path="/cases/:id/:step?"
            element={
              <>
                {node}
                <ToastHost />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}
const $ = <T extends Element = HTMLElement>(sel: string, within: ParentNode = document) => within.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string, within: ParentNode = document) => [...within.querySelectorAll<T>(sel)];
const clean = (s: string | null | undefined) => (s ?? '').replace(/[⁦⁩]/g, '');
const rowOf = (needle: string) => $$('[data-problem-row]').find((r) => clean(r.textContent).includes(needle))!;
const click = async (el: Element | null | undefined) => {
  await act(async () => void (el as HTMLElement | undefined)?.click());
  await settle();
};
const startWith = (teeth: Record<string, string[]>) => {
  openCase('prostho');
  writeTool('teeth', chartOf(teeth));
};
const choose = (teeth: Record<string, string[]>) =>
  act(async () => commitPlanChart(planOf(teeth) as never, { lang: 'en', system: 'FDI', specialtyId: current().specialty, tree: BUILTIN_TREE, dentition: 'permanent', auto: { lang: 'en' } }));
const rowSteps = (needle: string) => $$('[data-row-step]', rowOf(needle));
const stepTexts = () => Object.values(current().steps).flat().map((x) => x.text).sort();
const menuItems = () => $$('[role="menuitem"]');
const openMenu = async (trigger: Element) => {
  await act(async () => {
    (trigger as HTMLElement).focus();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await settle();
};
const itemNamed = (text: string) => menuItems().find((i) => clean(i.textContent).includes(text));
const same = (item: string, teeth: string[]) => Object.fromEntries(teeth.map((t) => [t, [item]]));
const SIX = ['16', '15', '14', '26', '25', '24'];
const caries = Object.fromEntries(SIX.map((t) => [t, ['caries.deep']]));

describe('the problem rows read well with several groups', () => {
  it('shows up to three steps in full, each with its stage menu', async () => {
    startWith({ '16': ['caries.deep'], '15': ['caries.deep'], '14': ['caries.deep'] });
    await mount(<PlanChapter />);
    await choose(same('crown', ['16', '15', '14']));
    const row = rowOf('Caries');
    expect(rowSteps('Caries').map((s) => clean(s.textContent).replace(/\s+/g, ' ').split(' in ')[0])).toEqual(['Step Crown: 16', 'Step Crown: 15', 'Step Crown: 14']);
    expect($('[data-row-fold]', row)).toBeNull();
    expect($$('[data-stage-picker]', row)).toHaveLength(3);
  });

  it('folds more than three steps to "6 steps · Show", opens them with the button and folds them again', async () => {
    startWith(caries);
    await mount(<PlanChapter />);
    await choose(same('crown', SIX));
    const row = rowOf('Caries');
    expect(rowSteps('Caries')).toHaveLength(0);
    expect(clean($('[data-row-fold]', row)!.textContent)).toContain('6 steps');
    const toggle = () => $<HTMLButtonElement>('[data-row-fold-toggle]', row)!;
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(toggle().textContent).toBe('Show');
    await click(toggle());
    expect(rowSteps('Caries')).toHaveLength(6);
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(toggle().textContent).toBe('Hide');
    await click(toggle());
    expect(rowSteps('Caries')).toHaveLength(0);
  });

  it('"Why:" shows only the reason of the row\'s own group', async () => {
    startWith({ '16': ['caries.deep'], '36': ['missing'] });
    await mount(<PlanChapter />);
    await choose({ '16': ['crown'], '36': ['crown'] });
    await act(async () => void setReasons('crown', 'crown@16', ['Open margin']));
    expect(clean($('[data-row-why]', rowOf('Caries'))!.textContent)).toBe('Why: Open margin');
    expect($('[data-row-why]', rowOf('Missing'))).toBeNull(); // the other tooth has its own line, with no reason
    await act(async () => void setReasons('crown', 'crown@36', ['Aesthetics']));
    expect(clean($('[data-row-why]', rowOf('Missing'))!.textContent)).toBe('Why: Aesthetics');
    expect(clean($('[data-row-why]', rowOf('Caries'))!.textContent)).toBe('Why: Open margin');
  });

  it('is in Arabic too (the folded count and its button use plural forms)', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    startWith(caries);
    await mount(<PlanChapter />);
    await choose(same('crown', SIX));
    const row = $$('[data-problem-row]')[0]!;
    expect($('[data-row-fold]', row)!.textContent).toContain('6 خطوات');
    expect($('[data-row-fold-toggle]', row)!.textContent).toBe('اعرض');
  });
});

describe('split and join, by the dentist only', () => {
  it('a problem row\'s step line has a menu: split per tooth, then join them again; each is one undo with a toast', async () => {
    startWith({ '16': ['caries.deep'], '26': ['caries.deep'] });
    await mount(<PlanChapter />);
    await choose(same('scaling', ['16', '26']));
    expect(stepTexts()).toEqual(['Scaling: 16, 26']);
    const menu = () => $<HTMLButtonElement>('[data-group-menu]', rowOf('Caries'))!;
    expect(menu().getAttribute('aria-label')).toBe('Split or join Scaling: 16, 26');
    await openMenu(menu());
    expect(menuItems().map((i) => clean(i.textContent))).toEqual(['Split per tooth', 'Split off some teeth…']); // nothing to join with yet
    const depth = useEditor.getState().past.length;
    await click(itemNamed('Split per tooth')!);
    expect(stepTexts()).toEqual(['Scaling: 16', 'Scaling: 26']);
    expect(current().plan.flatMap((r) => r.values).filter((v) => v.startsWith('Scaling')).sort()).toEqual(['Scaling: 16', 'Scaling: 26']);
    expect(useEditor.getState().past).toHaveLength(depth + 1);
    expect(document.body.textContent).toContain('Split into 2 steps. The photos stay with the first.');
    // the first part can be joined with the second
    const first = rowSteps('Caries')[0]!;
    await openMenu($<HTMLButtonElement>('[data-group-menu]', first)!);
    expect(menuItems().map((i) => clean(i.textContent))).toEqual(['Join with Scaling: 26']);
    await click(itemNamed('Join with Scaling: 26')!);
    expect(stepTexts()).toEqual(['Scaling: 16, 26']);
    expect(current().plan.flatMap((r) => r.values).filter((v) => v.startsWith('Scaling'))).toEqual(['Scaling: 16, 26']);
    await act(async () => void useEditor.getState().undo());
    expect(stepTexts()).toEqual(['Scaling: 16', 'Scaling: 26']);
  });

  it('"Split off some teeth…" asks which teeth, and needs at least one to go and one to stay', async () => {
    startWith({ '16': ['caries.deep'], '15': ['caries.deep'], '14': ['caries.deep'] });
    await mount(<PlanChapter />);
    await choose(same('scaling', ['16', '15', '14']));
    await openMenu($<HTMLButtonElement>('[data-group-menu]', rowOf('Caries'))!);
    await click(itemNamed('Split off some teeth…')!);
    const dialog = () => $('[data-split-off]')!;
    expect($$('[data-split-tooth]', dialog()).map((b) => b.dataset.splitTooth)).toEqual(['16', '15', '14']);
    const go = () => $<HTMLButtonElement>('[data-split-off-do]')!;
    expect(go().disabled).toBe(true);
    await click($('[data-split-tooth="14"]'));
    await click($('[data-split-tooth="15"]'));
    await click($('[data-split-tooth="16"]'));
    expect(go().disabled).toBe(true); // all of them cannot go
    await click($('[data-split-tooth="16"]'));
    expect(go().disabled).toBe(false);
    await click(go());
    expect(stepTexts()).toEqual(['Scaling: 15, 14', 'Scaling: 16']);
    expect($('[data-split-off]')).toBeNull();
  });

  it('a ticked step has no menu', async () => {
    startWith({ '16': ['caries.deep'], '26': ['caries.deep'] });
    await mount(<PlanChapter />);
    await choose(same('scaling', ['16', '26']));
    expect($('[data-group-menu]', rowOf('Caries'))).not.toBeNull();
    const stage = deriveJourney(current(), getSpecialty('prostho')).stages.find((s) => s.steps.length)!;
    const { cycleMark, writeJourney } = await import('../journey');
    await act(async () => useEditor.getState().update((d) => writeJourney(d, cycleMark(d.journey, stage.id, 'Scaling: 16, 26', 1))));
    expect($('[data-group-menu]', rowOf('Caries'))).toBeNull();
  });

  it('Plan\'s "Treatment steps, in order" has the menu at the end of the row, and Track has the items in the row\'s "…" menu', async () => {
    startWith({ '16': ['caries.deep'], '26': ['caries.deep'] });
    await mount(<PlanChapter />);
    await choose(same('scaling', ['16', '26']));
    await click($('[data-fold-toggle="steps"]'));
    const inPlan = $<HTMLButtonElement>('[data-treatment-steps] [data-group-menu]')!;
    expect(inPlan).not.toBeNull();
    await openMenu(inPlan);
    expect(menuItems().map((i) => clean(i.textContent))).toEqual(['Split per tooth', 'Split off some teeth…']);
    await click(itemNamed('Split per tooth')!);
    expect(stepTexts()).toEqual(['Scaling: 16', 'Scaling: 26']);
    act(() => root?.unmount());
    host?.remove();
    root = host = null;
    await mount(<TrackStep />, `/cases/${current().id}/track`);
    const trackMenu = $$<HTMLButtonElement>('[data-chip-menu]')[0]!;
    await openMenu(trackMenu);
    expect(menuItems().map((i) => clean(i.textContent))).toContain('Join with Scaling: 26');
    await click(itemNamed('Join with Scaling: 26')!);
    expect(stepTexts()).toEqual(['Scaling: 16, 26']);
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    startWith({ '16': ['caries.deep'], '26': ['caries.deep'] });
    await mount(<PlanChapter />);
    await choose(same('scaling', ['16', '26']));
    await openMenu($<HTMLButtonElement>('[data-group-menu]', $$('[data-problem-row]')[0]!)!);
    expect(menuItems().map((i) => clean(i.textContent))).toEqual(['قسّم لكل سن خطوة', 'افصل بعض الأسنان…']);
  });
});

describe('the cycle switch OFF leaves the page as it was', () => {
  it('shows nothing of this on the plan page without the connected flow', async () => {
    setCycle(false);
    startWith({ '16': ['caries.deep'] });
    await mount(<PlanChapter />);
    expect($('[data-group-menu]')).toBeNull();
    expect($('[data-row-fold]')).toBeNull();
  });
});
