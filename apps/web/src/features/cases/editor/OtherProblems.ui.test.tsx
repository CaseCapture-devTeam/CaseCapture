import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { useEditor } from '@/app/stores';
import { useLearning } from '@/features/learning/engine';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { preloadEditors } from '@/features/specialties/widgets/editors';
import { usePlanChartAsk } from '@/features/specialties/widgets/teeth/planChartAsk';
import { CEPH_SETS } from '@/features/specialties/widgets/tools/ceph.tool';
import { useToothOptions } from '@/features/specialties/widgets/teeth/mine.store';
import { typeInto } from '@/features/specialties/widgets/ui.testkit';
import { current, openCase, setCycle, writeTool } from '../cycle/cycle.testkit';
import { useOtherAsk } from '../cycle/useOtherAsk';
import { PlanChapter } from './PlanChapter';

/** Other findings: every problem of the Diagnose tab that is not tied to a tooth, with its state, "Choose a treatment", a select mode for several at once, and the pop-up. */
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
  useLearning.setState({ items: new Map(), pairs: new Map() });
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
/** An SVG tooth has no .click(): a real click event. */
const tapTooth = async (fdi: string) => {
  await act(async () => void $(`[data-fdi="${fdi}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
  await settle();
};
const row = (text: string) => $$('[data-problem-row]').find((r) => clean(r.textContent).includes(text))!;
/** Browse all by specialty, then the case's own group (Orthodontics, first), then the item with kinds, then one kind. */
const browse = async (root: string, leaf: string) => {
  await click($('[data-browse]'));
  expect($$('[data-group-tile]')[0]!.getAttribute('data-group-tile')).toBe('ortho');
  await click($('[data-group-tile="ortho"]'));
  await click($(`[data-option="${root}"]`));
  await click($(`[data-option="${leaf}"]`));
};
/** Browse all by specialty: how many items each tile says. The tooth pop-up shows exactly these (see OptionPicker.ui.test.tsx). */
export const TILE_COUNTS = { ortho: 15, prostho: 7, resto: 5, endo: 3, perio: 3, implant: 1, surgery: 4, pedo: 3, other: 2 };
const tileCounts = () => Object.fromEntries($$('[data-group-tile]').map((g) => [g.getAttribute('data-group-tile'), Number(/(\d+)/.exec(g.getAttribute('aria-label') ?? '')?.[1])]));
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

describe('Other findings', () => {
  it('lists the findings under their column and the readings under "From your records", each with its state and a 44 px button', async () => {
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

  it('"Choose a treatment" opens the tooth pop-up for the finding: a box, "You use most" first, search, Browse all by specialty; a tap plans it and the row says so', async () => {
    await mount();
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    expect($('[data-other-dialog]')).not.toBeNull();
    // the header is the finding and where it comes from
    expect(clean($('[role="dialog"] h2')!.textContent)).toBe('Posterior crossbite');
    expect(clean($('[data-other-source]')!.textContent)).toBe('Dental finding');
    // the box of the tooth pop-up: Found / Planned / Steps
    expect(clean($('[data-tooth-story]')!.textContent)).toContain('Found: Posterior crossbite');
    expect(clean($('[data-tooth-story]')!.textContent)).toContain('Nothing planned yet');
    expect(clean($('[data-tooth-story]')!.textContent)).toContain('Steps: none yet');
    expect(clean($('[data-block="used"] h3')!.textContent)).toBe('You use most');
    expect($$('[data-block="used"] [data-option]').map((b) => b.getAttribute('data-option'))).toEqual(['mExpansion.rme', 'mExpansion.marpe', 'mExpansion.quadHelix', 'mExpansion.sarpe']);
    expect($<HTMLInputElement>('[data-option-search]')!.placeholder).toBe('Search a treatment…');
    expect(clean($('[data-browse]')!.textContent)).toBe('Browse all by specialty');
    expect($$('[data-add-own]').length).toBe(1);
    expect($('[data-block="held"]')).toBeNull();
    await click($('[data-block="used"] [data-option="mExpansion.rme"]'));
    expect(current().plan.find((p) => p.label === 'Special procedure')!.values).toEqual(['Rapid Maxillary Expansion']);
    // the tapped tile stays where it is, ticked
    expect($('[data-block="used"] [data-option="mExpansion.rme"]')!.getAttribute('aria-pressed')).toBe('true');
    expect($('[data-other-decide] [data-stage-picker]')).not.toBeNull();
    expect(clean($('[data-tooth-story]')!.textContent)).toContain('Planned: Rapid Maxillary Expansion');
    // a second treatment from Browse all by specialty: it opens on Orthodontics, then the group, then the item
    await browse('mAppliance', 'mAppliance.mbt');
    expect(Object.values(current().problemPlans!)[0]!.items).toHaveLength(2);
    expect(current().plan.find((p) => p.label === 'Appliance')!.values).toEqual(['MBT']);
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
    expect(clean($('[data-other-bar-go]')!.textContent)).toBe('Choose a treatment for 2 findings');
    await click($('[data-other-bar-go]'));
    expect(clean($('[role="dialog"] h2')!.textContent)).toBe('Treatment for 2 findings');
    expect(clean($('[data-block="used"] h3')!.textContent)).toBe('You use most');
    expect($('[data-block="used"] [data-answers]')!.textContent).toMatch(/^answers \d$/);
    expect(clean($('[data-tooth-story]')!.textContent)).toContain('Found: Posterior crossbite, Upper crowding');
    await browse('mAppliance', 'mAppliance.mbt');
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
    expect(clean($('[data-block="used"] h3')!.textContent)).toBe('الأكثر استخداماً عندك');
  });

  it('every row says where it comes from: a reading names its tool and measure, a column chip its column, a key finding he typed says so', async () => {
    useEditor.getState().update((d) => {
      d.findings = [...d.findings, { text: 'Asymmetric smile', flag: true }];
    });
    await mount();
    const src = (text: string) => clean(row(text).querySelector('[data-other-source]')?.textContent);
    expect(src('Posterior crossbite')).toBe('Dental finding');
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

  it('the pop-up has the same sections as the tooth pop-up: On this finding, You use most, Search, Browse all by specialty, Add your own', async () => {
    await mount();
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    const first = Array.from($('[data-picker-depth="0"]')!.children).map((e) => e.getAttribute('data-block') ?? (e.hasAttribute('data-search-slot') ? 'search' : e.hasAttribute('data-growth-switch') ? 'growth' : 'actions'));
    expect(first).toEqual(['growth', 'used', 'search', 'actions']);
    // choosing from the search makes the first section appear: On this finding
    typeInto($<HTMLInputElement>('[data-option-search]'), 'miniscrew');
    await settle();
    const ids = $$('[data-result]').map((b) => b.getAttribute('data-option'));
    expect(ids).toContain('mAnchorage.tad');
    // only treatments are results, never the group of kinds they sit under
    expect(ids).not.toContain('mAnchorage');
    expect($('[data-block="used"]')).toBeNull();
    await click($('[data-result][data-option="mAnchorage.tad"]'));
    expect(current().plan.find((p) => p.label === 'Anchorage')!.values).toEqual(['TAD / miniscrew']);
    expect(clean($('[data-block="held"] h3')!.textContent)).toBe('On this finding');
    expect($$('[data-block="held"] [data-held-chip]').map((b) => b.getAttribute('data-held-chip'))).toEqual(['mAnchorage.tad']);
    typeInto($<HTMLInputElement>('[data-option-search]'), 'zzzz');
    await settle();
    expect($('[data-no-match]')).not.toBeNull();
    // taking it off the chip of "On this finding" takes the treatment off the finding
    typeInto($<HTMLInputElement>('[data-option-search]'), '');
    await settle();
    await click($('[data-block="held"] [data-held-chip]'));
    expect(Object.values(current().problemPlans ?? {}).flatMap((p) => p.items)).toHaveLength(0);
  });

  it('Browse all by specialty opens on Orthodontics, with the whole-mouth items and their marks; a kind plans once with its line, step and link', async () => {
    await mount();
    await click(row('Upper crowding').querySelector('[data-plan-other]'));
    await click($('[data-browse]'));
    // the SAME tiles as the tooth pop-up (one catalogue), with the same counts; Orthodontics = the tooth moves + the 14 whole-mouth groups
    expect(tileCounts()).toEqual(TILE_COUNTS);
    expect($('[data-group-tile="ortho"]')!.hasAttribute('data-case-group')).toBe(true);
    await click($('[data-group-tile="ortho"]'));
    expect($$('[data-option]').map((b) => b.getAttribute('data-option'))).toEqual(['orthoMove', 'mAppliance', 'mExtraction', 'mSpace', 'mAnchorage', 'mExpansion', 'mGrowth', 'mVertical', 'mMechanics', 'mHabits', 'mImpacted', 'mSurgery', 'mFinishing', 'mRetention', 'mAligner']);
    await click($('[data-option="mExtraction"]'));
    // no "Just Extraction pattern": only a treatment can be chosen
    expect($$('[data-option]').map((b) => b.getAttribute('data-option'))).toEqual(['mExtraction.none', 'mExtraction.fours', 'mExtraction.upper4Lower5', 'mExtraction.fives', 'mExtraction.upper4', 'mExtraction.upper5', 'mExtraction.lowerIncisor', 'mExtraction.lowerPm', 'mExtraction.secondMolars', 'mExtraction.asymmetric', 'mExtraction.firstMolars', 'mExtraction.serial', 'mExtraction.therapeutic']);
    expect($('[data-option="mExtraction.fours"] [data-occlusal-swatch]')).not.toBeNull();
    await click($('[data-option="mExtraction.fours"]'));
    expect(current().plan.find((p) => p.label === 'Extractions')!.values).toEqual(['UR4 / UL4 / LR4 / LL4']);
    const item = Object.values(current().problemPlans!)[0]!.items;
    expect(item).toHaveLength(1);
    expect(item[0]).toMatchObject({ row: 'Extractions', value: 'UR4 / UL4 / LR4 / LL4' });
    expect(current().plan.flatMap((p) => p.values).filter((v) => v === 'UR4 / UL4 / LR4 / LL4')).toHaveLength(1);
    expect(current().plan.find((p) => p.label === 'Extractions')!.values).toHaveLength(1);
  });

  it('pressing Escape while "Which teeth?" is open returns to the picker instead of closing the pop-up (#8)', async () => {
    await mount();
    await click(row('Upper crowding').querySelector('[data-plan-other]'));
    typeInto($<HTMLInputElement>('[data-option-search]'), 'crown');
    await settle();
    await click($('[data-result][data-option="crown.zirconia"]'));
    expect($('[data-teeth-ask]')).not.toBeNull();
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect($('[data-teeth-ask]')).toBeNull();
    expect($('[data-other-dialog]')).not.toBeNull();
    expect($('[data-option-search]')).not.toBeNull();
  });

  it('a TOOTH treatment chosen for a finding asks "Which teeth?" right there: Done waits for a tooth and says why; then the chart, the plan line, the step and the link all get those teeth', async () => {
    await mount();
    await click(row('Upper crowding').querySelector('[data-plan-other]'));
    await click($('[data-browse]'));
    await click($('[data-group-tile="prostho"]'));
    await click($('[data-option="crown"]'));
    await click($('[data-option="crown.zirconia"]'));
    // nothing is written yet; the question replaces the choices, with the quick choices and the map
    expect($('[data-teeth-ask]')).not.toBeNull();
    expect(Object.keys(current().problemPlans ?? {})).toHaveLength(0);
    expect($$('[data-quick]').map((b) => b.getAttribute('data-quick'))).toEqual(expect.arrayContaining(['whole', 'upper', 'lower']));
    const done = () => $<HTMLButtonElement>('[data-teeth-done]')!;
    expect(done().disabled).toBe(true);
    expect(clean($('[data-teeth-status]')!.textContent)).toBe('Pick the teeth for Crown · zirconia');
    await tapTooth('26');
    await tapTooth('16');
    expect(done().disabled).toBe(false);
    expect(clean($('[data-teeth-status]')!.textContent)).toBe('Teeth: 16, 26');
    await click(done());
    expect($('[data-teeth-ask]')).toBeNull();
    // the tooth chart holds the treatment on exactly those teeth
    const chart = (current().widgets as { teethPlan?: { teeth: Record<string, { plan: string[] }> } }).teethPlan!;
    expect(Object.entries(chart.teeth).map(([f, e]) => [f, e.plan]).sort()).toEqual([['16', ['crown.zirconia']], ['26', ['crown.zirconia']]]);
    // its plan line and its step were written as the tooth chart writes them, and the finding keeps the link with the chart option and the teeth
    // (the chart may make one line and step for both teeth or one for each tooth, as the dentist taught it: the finding links to each)
    const links = Object.values(current().problemPlans!)[0]!.items;
    expect(links.every((l) => l.item === 'crown.zirconia')).toBe(true);
    expect(links.flatMap((l) => l.teeth ?? []).sort()).toEqual(['16', '26']);
    for (const l of links) {
      expect(l.value).toMatch(/Crown/);
      expect(l.step).toMatch(/Crown/);
      expect(current().plan.flatMap((p) => p.values)).toContain(l.value);
    }
    expect($('[data-block="held"]')!.textContent).toMatch(/zirconia/i);
    // taking it off the finding takes it off the chart too
    await click($('[data-block="held"] [data-held-chip]'));
    const after = (current().widgets as { teethPlan?: { teeth: Record<string, unknown> } }).teethPlan;
    expect(Object.keys(after?.teeth ?? {})).toHaveLength(0);
    expect(Object.values(current().problemPlans ?? {}).flatMap((p) => p.items)).toHaveLength(0);
  });

  it('a treatment that also serves the whole mouth (scaling) starts on Full mouth, and a search finds items of every specialty', async () => {
    await mount();
    await click(row('Gummy smile').querySelector('[data-plan-other]'));
    typeInto($<HTMLInputElement>('[data-option-search]'), 'scaling');
    await settle();
    await click($('[data-result] , [role="option"]'));
    expect($('[data-teeth-ask]')).not.toBeNull();
    expect(clean($('[data-teeth-status]')!.textContent)).toBe('Full mouth');
    expect($<HTMLButtonElement>('[data-teeth-done]')!.disabled).toBe(false);
    await click($('[data-teeth-back]'));
    expect($('[data-teeth-ask]')).toBeNull();
    typeInto($<HTMLInputElement>('[data-option-search]'), 'hawley');
    await settle();
    expect(clean($('[data-search-slot]')!.parentElement!.textContent)).toContain('Hawley');
  });

  it('what he picked before comes first in "You use most", ahead of the starter list', async () => {
    await mount();
    useLearning.setState({ items: new Map(), pairs: new Map() });
    // he plans Roth for "Posterior crossbite" once: the next time those words come up, Roth leads the tiles
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    await browse('mAppliance', 'mAppliance.roth');
    await click($('[data-other-done]'));
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    await click($('[data-block="held"] [data-held-chip]'));
    await click($('[data-other-done]'));
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    const ids = $$('[data-block="used"] [data-option]').map((b) => b.getAttribute('data-option'));
    expect(ids[0]).toBe('mAppliance.roth');
    expect(ids.slice(1)).toEqual(['mExpansion.rme', 'mExpansion.marpe', 'mExpansion.quadHelix']);
  });

  it('Growing | Adult is always asked, never guessed: it is in the pop-up of an orthodontic case, works the tiles out again, and is kept in the case for every problem', async () => {
    await mount();
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    const sw = $$('[data-growth-switch] [role="radio"]');
    expect(sw.map((b) => clean(b.textContent))).toEqual(['Growing', 'Adult']);
    expect(sw.map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'false']);
    expect(current().orthoGrowth).toBeUndefined();
    await click(sw[1]);
    expect(current().orthoGrowth).toMatchObject({ v: 'adult' });
    expect($$('[data-growth-switch] [role="radio"]').map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    expect($$('[data-block="used"] [data-option]').map((b) => b.getAttribute('data-option'))).toEqual(['mExpansion.marpe', 'mExpansion.sarpe', 'mExpansion.crossElastics']);
    await click($$('[data-growth-switch] [role="radio"]')[0]);
    expect($$('[data-block="used"] [data-option]').map((b) => b.getAttribute('data-option'))).toEqual(['mExpansion.rme', 'mExpansion.quadHelix', 'mExpansion.plate']);
    await click($('[data-other-done]'));
    // the answer belongs to the case: the next problem opens with it
    await click(row('Upper crowding').querySelector('[data-plan-other]'));
    expect($$('[data-growth-switch] [role="radio"]').map((b) => b.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect($$('[data-block="used"] [data-option]').map((b) => b.getAttribute('data-option'))).toEqual(['mSpace.ipr', 'mSpace.distalTad', 'mExtraction.fours']);
  });

  it('Add your own is the tooth pop-up form (with the plan row): it saves to his own list, ticks the new item, and offers it for the next problem and the next case', async () => {
    await mount();
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    await click($('[data-add-own]'));
    expect($('[data-own-form]')).not.toBeNull();
    expect($$('[data-own-row]').length).toBe(6);
    typeInto($<HTMLInputElement>('[data-own-name]'), 'Habit breaker');
    await click($('[data-own-row="Appliance"]'));
    await click($('[data-own-save]'));
    expect($('[data-own-form]')).toBeNull();
    expect(useToothOptions.getState().mine.whole).toMatchObject([{ label: { en: 'Habit breaker' }, row: 'Appliance' }]);
    expect(current().plan.find((p) => p.label === 'Appliance')!.values).toEqual(['Habit breaker']);
    expect(Object.values(current().problemPlans!)[0]!.items[0]).toMatchObject({ row: 'Appliance', value: 'Habit breaker' });
    expect($('[data-block="held"]')!.textContent).toContain('Habit breaker');
    await click($('[data-other-done]'));
    // another problem of the same case, and a fresh case: it is offered, not ticked, with a pencil to change it
    await click(row('Upper crowding').querySelector('[data-plan-other]'));
    await click($('[data-browse]'));
    await click($('[data-group-tile="other"]'));
    expect(clean($('[data-block="own"]')!.textContent)).toContain('Habit breaker');
    expect($('[data-block="own"] [data-option]')!.getAttribute('aria-pressed')).toBe('false');
    expect($('[data-own-edit]')).not.toBeNull();
    await click($('[data-other-done]'));
    act(() => root?.unmount());
    host?.remove();
    seed();
    await mount();
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    typeInto($<HTMLInputElement>('[data-option-search]'), 'habit');
    await settle();
    expect($$('[data-result]').map((r) => clean(r.textContent))[0]).toContain('Habit breaker');
  });

  it('an own treatment saved by the first version of this pop-up (mine.whole) is offered as an own item of the same pop-up', async () => {
    useToothOptions.getState().edit((m, at) => ({ ...m, updatedAt: at, whole: [{ id: 'u_old11111', label: { en: 'Old habit', ar: 'Old habit' }, mark: { badge: 'OH', color: 'green' }, row: 'Retention' }] }));
    await mount();
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    await click($('[data-browse]'));
    expect(clean($('[data-group-tile="other"]')!.textContent)).toContain('My own and other');
    await click($('[data-group-tile="other"]'));
    await click($('[data-block="own"] [data-option="u_old11111"]'));
    expect(current().plan.find((p) => p.label === 'Retention')!.values).toEqual(['Old habit']);
  });

  it('the pop-up and its form work in Arabic, with the items named in Arabic', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await mount();
    await click(row('Posterior crossbite').querySelector('[data-plan-other]'));
    expect($<HTMLInputElement>('[data-option-search]')!.placeholder).toBe('ابحث عن علاج…');
    expect(clean($('[data-block="used"] h3')!.textContent)).toBe('الأكثر استخداماً عندك');
    await click($('[data-browse]'));
    expect(clean($('[data-group-tile="ortho"]')!.textContent)).toContain('التقويم');
    await click($('[data-group-tile="ortho"]'));
    expect(clean($('[data-option="mAppliance"]')!.textContent)).toContain('الجهاز');
    await click($('[data-option="mAppliance"]'));
    expect(clean($('[data-option="mAppliance.aligners"]')!.textContent)).toContain('مصففات شفافة');
    await click($('[data-option="mAppliance.aligners"]'));
    expect(clean($('[data-tooth-story]')!.textContent)).toContain('Clear aligners');
    await click($('[data-level-first]'));
    await click($('[data-level-first]'));
    await click($('[data-level-first]'));
    expect(clean($('[data-block="held"] h3')!.textContent)).toBe('على هذه النتيجة');
    await click($('[data-add-own]'));
    expect(clean($('[data-own-form]')!.textContent)).toContain('يذهب في هذا الجزء من الخطة');
  });
});
