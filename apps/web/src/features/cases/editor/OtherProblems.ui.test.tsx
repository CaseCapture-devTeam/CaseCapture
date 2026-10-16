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
    expect($$('[data-write="treatment"]').length).toBeGreaterThan(0);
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
});
