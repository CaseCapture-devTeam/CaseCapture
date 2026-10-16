import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { useEditor } from '@/app/stores';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { preloadEditors } from '@/features/specialties/widgets/editors';
import { usePlanChartAsk } from '@/features/specialties/widgets/teeth/planChartAsk';
import { CEPH_SETS } from '@/features/specialties/widgets/tools/ceph.tool';
import { useToothOptions } from '@/features/specialties/widgets/teeth/mine.store';
import { typeInto } from '@/features/specialties/widgets/ui.testkit';
import { current, openCase, setCycle, writeTool } from '../cycle/cycle.testkit';
import { useOtherAsk } from '../cycle/useOtherAsk';
import { PlanChapter } from './PlanChapter';

/** Other problems: every problem of the Diagnose tab that is not tied to a tooth, with its state, "Choose a treatment", a select mode for several at once, and the pop-up. */
vi.setConfig({ testTimeout: 30000 });
let root: Root | null = null;
let host: HTMLElement | null = null;

const setMedia = (wide: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: wide && q.includes('min-width'), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
};

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await openUserDb('other-problems-ui-test');
  await preloadEditors(['teethPlan']);
}, 120_000);
afterAll(() => deleteUserDb('other-problems-ui-test'));
beforeEach(async () => {
  setCycle(true);
  setMedia(true);
  await i18n.changeLanguage('en');
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:ui');
  URL.revokeObjectURL = vi.fn();
  seed();
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  useOtherAsk.getState().close();
  useToothOptions.getState().clear();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  usePlanChartAsk.setState({ pending: null });
  setCycle(null);
  applyDir('en');
  setMedia(false);
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 40))));
const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const clean = (s: string | null | undefined) => (s ?? '').replace(/[⁦-⁩]/g, '').replace(/\s+/g, ' ').trim();
const click = async (el: Element | null | undefined) => {
  await act(async () => void (el as HTMLElement | undefined)?.click());
  await settle();
};
const row = (text: string) => $$('[data-problem-row]').find((r) => clean(r.textContent).includes(text))!;
const GONIAL = 'Small gonial angle (closed, horizontal form)';

async function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[`/cases/${current().id}/plan`]}>
        <Routes>
          <Route path="/cases/:id/:step?" element={<PlanChapter />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}

/** An orthodontic case: three dental problems that are not tied to a tooth, and a small gonial angle on the cephalogram. */
function seed() {
  openCase('ortho');
  useEditor.getState().update((d) => {
    d.problem['2'] = [
      { text: 'Posterior crossbite', hl: false },
      { text: 'Upper crowding', hl: false },
      { text: 'Gummy smile', hl: false },
    ];
  });
  writeTool('ceph', { formatVersion: 1, gonial: 115, saddle: 123, articular: 143, _sets: CEPH_SETS.map((s) => s.id) });
}

describe('Other problems', () => {
  it('lists the problems under their column and the readings under "From your records", each with its state and a 44 px button', async () => {
    await mount();
    expect(clean($('[data-other-problems]')!.textContent)).toContain('Dental');
    expect(clean($('[data-other-records]')?.textContent)).toContain('From your records');
    expect(clean($('[data-other-records]')?.textContent)).toContain(GONIAL);
    expect(clean($('[data-other-summary]')?.textContent)).toBe('Planned 0 of 3 · 2 readings outside the norm you can plan for');
    const r = row('Posterior crossbite');
    expect(clean(r.textContent)).toContain('Not planned yet');
    expect(r.querySelector('[data-plan-other]')!.className).toContain('min-h-11');
    expect(clean($('[data-other-problems]')!.textContent)).not.toContain('Not tied to a tooth');
  });

  it('"Choose a treatment" opens the pop-up with the suggestions first; a tap plans it and the row says so', async () => {
    await mount();
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    expect($('[data-other-dialog]')).not.toBeNull();
    expect(clean($('[data-other-suggested] h4')!.textContent)).toBe('Suggested for this problem');
    expect($$('[data-other-suggested] [data-treat]').map((b) => b.getAttribute('data-treat'))).toEqual(['Special procedure|Rapid Maxillary Expansion', 'Special procedure|Quad Helix']);
    // every treatment of the plan rows is there too, and a way to write your own
    expect($$('[data-other-row]').map((s) => s.getAttribute('data-other-row'))).toEqual(['Appliance', 'Extractions', 'Anchorage', 'Special procedure', 'Additional dental TTT', 'Retention']);
    expect($$('[data-add-own]').length).toBe(1);
    await click($('[data-other-suggested] [data-treat="Special procedure|Rapid Maxillary Expansion"]'));
    expect(current().plan.find((p) => p.label === 'Special procedure')!.values).toEqual(['Rapid Maxillary Expansion']);
    expect($('[data-other-decide] [data-stage-picker]')).not.toBeNull();
    // a second treatment for the same problem
    await click($('[data-other-row="Appliance"] [data-treat="Appliance|MBT"]'));
    expect(Object.values(current().problemPlans!)[0]!.items).toHaveLength(2);
    await click($('[data-other-done]'));
    expect($('[data-other-dialog]')).toBeNull();
    expect(clean(row('Posterior crossbite').textContent)).toMatch(/Planned: Rapid Maxillary Expansion · .*; MBT · /);
    expect(row('Posterior crossbite').querySelector('[data-plan-other]')!.getAttribute('data-plan-other')).toBe('change');
    expect(clean($('[data-other-summary]')?.textContent)).toContain('Planned 1 of 3');
  });

  it('Select turns the rows into check boxes; with two ticked the bar opens the pop-up for both; the treatment is written once', async () => {
    await mount();
    await click($('[data-other-select]'));
    expect($$('[data-other-pick]')).toHaveLength(5);
    expect($('[data-other-pick]')!.closest('label')!.className).toContain('min-h-11');
    expect(($('[data-other-bar-go]') as HTMLButtonElement).disabled).toBe(true);
    await click(row('Posterior crossbite').querySelector('[data-other-pick]'));
    await click(row('Upper crowding').querySelector('[data-other-pick]'));
    expect(clean($('[data-other-bar-go]')!.textContent)).toBe('Choose a treatment for 2 problems');
    await click($('[data-other-bar-go]'));
    expect(clean($('[role="dialog"] h2')!.textContent)).toBe('Treatment for 2 problems');
    expect(clean($('[data-other-suggested] h4')!.textContent)).toBe('Suggested for these problems');
    expect($('[data-other-suggested] [data-treat] [data-answers]')!.textContent).toMatch(/^answers \d$/);
    await click($('[data-other-row="Appliance"] [data-treat="Appliance|MBT"]'));
    const c = current();
    expect(c.plan.find((p) => p.label === 'Appliance')!.values).toEqual(['MBT']);
    expect(Object.keys(c.problemPlans!)).toHaveLength(2);
    await click($('[data-other-done]'));
    // the pop-up closing ends the select mode
    expect($('[data-other-bar]')).toBeNull();
    expect(clean(row('Posterior crossbite').textContent)).toContain('Planned: MBT');
    expect(clean(row('Upper crowding').textContent)).toContain('Planned: MBT');
  });

  it('Escape leaves select mode without opening anything', async () => {
    await mount();
    await click($('[data-other-select]'));
    expect($('[data-other-bar]')).not.toBeNull();
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect($('[data-other-bar]')).toBeNull();
    expect($('[data-other-select]')).not.toBeNull();
    expect($('[data-other-dialog]')).toBeNull();
  });

  it('works in Arabic (right to left)', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await mount();
    expect(document.documentElement.dir).toBe('rtl');
    expect(clean($('[data-other-summary]')?.textContent)).toContain('خُطِّط 0 من 3');
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    expect(clean($('[data-other-suggested] h4')!.textContent)).toBe('مقترح لهذه المشكلة');
  });

  it('every row says where it comes from: a reading names its tool and measure, a column chip its column, a key finding he typed says so', async () => {
    useEditor.getState().update((d) => {
      d.findings = [...d.findings, { text: 'Asymmetric smile', flag: true }];
    });
    await mount();
    const src = (text: string) => clean(row(text).querySelector('[data-other-source]')?.textContent);
    expect(src('Posterior crossbite')).toBe('Dental problem');
    expect(src(GONIAL)).toBe('From Cephalometric analysis: Gonial angle (Ar–Go–Me) 115°');
    // a key finding with no column and no tool has a group of its own, named, ahead of the columns
    expect(src('Asymmetric smile')).toBe('Key finding you typed');
    expect($$('[data-other-group]').map((g) => g.getAttribute('data-other-group'))[0]).toBe('Key findings');
    expect(row('Asymmetric smile').closest('[data-other-group]')!.getAttribute('data-other-group')).toBe('Key findings');
    // the source line sits under the title, small and quiet, in a body that leaves the button its place (it wraps in its own space, never the button)
    const line = row('Posterior crossbite').querySelector('[data-other-source]')!;
    expect(line.className).toContain('text-[12.5px]');
    expect(line.className).toContain('text-ink-3');
    expect(line.parentElement!.className).toContain('basis-40');
  });

  it('the pop-up is the tooth picker in plan groups: search first, suggestions, then tiles by plan group; search filters the tiles', async () => {
    await mount();
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    const kids = Array.from($('[data-other-picker]')!.children).map((e) => (e.matches('[role=search]') ? 'search' : e.hasAttribute('data-other-suggested') ? 'suggested' : e.hasAttribute('data-other-row') ? 'group' : 'other'));
    expect(kids.slice(0, 3)).toEqual(['search', 'suggested', 'group']);
    expect($('[data-other-row="Appliance"] [data-treat="Appliance|MBT"] [data-whole-mark]')!.textContent).toBe('MB');
    typeInto($<HTMLInputElement>('[data-other-search]'), 'mini');
    await settle();
    expect($$('[data-other-results] [data-treat]').map((b) => b.getAttribute('data-treat'))).toContain('Special procedure|Miniscrew');
    expect($$('[data-other-results] [data-treat]').every((b) => /mini/i.test(b.getAttribute('data-treat')!))).toBe(true);
    expect($('[data-other-suggested]')).toBeNull();
    await click($('[data-other-results] [data-treat="Special procedure|Miniscrew"]'));
    expect(current().plan.find((p) => p.label === 'Special procedure')!.values).toEqual(['Miniscrew']);
    typeInto($<HTMLInputElement>('[data-other-search]'), 'zzzz');
    await settle();
    expect($('[data-no-match]')).not.toBeNull();
    expect(clean($('[data-other-results] [data-add-own]')!.textContent)).toBe('Add “zzzz” as your own');
  });

  it('Add your own opens the same form as the tooth pop-up, saves to his own list, ticks the new tile, and the tile is there for the next problem and the next case', async () => {
    await mount();
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    await click($('[data-other-picker] > div > [data-add-own]'));
    expect($('[data-own-form]')).not.toBeNull();
    expect($$('[data-own-row]').length).toBe(6);
    typeInto($<HTMLInputElement>('[data-own-name]'), 'Habit breaker');
    await click($('[data-own-row="Appliance"]'));
    await click($('[data-own-save]'));
    expect($('[data-own-form]')).toBeNull();
    expect(useToothOptions.getState().mine.whole).toMatchObject([{ label: { en: 'Habit breaker' }, row: 'Appliance' }]);
    const tile = $('[data-other-row="Appliance"] [data-treat="Appliance|Habit breaker"]')!;
    expect(tile.getAttribute('aria-pressed')).toBe('true');
    expect(current().plan.find((p) => p.label === 'Appliance')!.values).toEqual(['Habit breaker']);
    expect(Object.values(current().problemPlans!)[0]!.items[0]).toMatchObject({ row: 'Appliance', value: 'Habit breaker' });
    await click($('[data-other-done]'));
    // another problem of the same case, and a fresh case: the tile is offered, not ticked
    await click(row('Upper crowding').querySelector('[data-plan-other]'));
    expect($('[data-other-row="Appliance"] [data-treat="Appliance|Habit breaker"]')!.getAttribute('aria-pressed')).toBe('false');
    expect($('[data-own-edit]')).not.toBeNull();
    await click($('[data-other-done]'));
    act(() => root?.unmount());
    host?.remove();
    seed();
    await mount();
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    expect($('[data-other-row="Appliance"] [data-treat="Appliance|Habit breaker"]')).not.toBeNull();
  });

  it('the pop-up and its form work in Arabic', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await mount();
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    expect($<HTMLInputElement>('[data-other-search]')!.placeholder).toBe('ابحث عن علاج');
    await click($('[data-other-picker] > div > [data-add-own]'));
    expect(clean($('[data-other-form]')!.textContent)).toContain('يذهب في هذا الجزء من الخطة');
  });
});
