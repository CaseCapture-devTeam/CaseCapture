import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { useEditor } from '@/app/stores';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { preloadEditors } from '@/features/specialties/widgets/editors';
import { usePlanChartAsk } from '@/features/specialties/widgets/teeth/planChartAsk';
import { useDotsNote } from '../cycle/DotsNote';
import { useLinkSteps } from '../cycle/UnplannedMenu';
import { chartOf, current, openCase, setCycle, writeTool } from '../cycle/cycle.testkit';
import { PlanChapter } from './PlanChapter';

/**
 * Plan: a problem that still waits for a treatment has a ⋯ menu with "Not treating this", "Treated by steps already planned…" and "Remove from the list"; the counts follow, and every one of them can
 * be taken back. English and Arabic. Also the quiet line that explains the coloured dots.
 */
vi.setConfig({ testTimeout: 30000 });
let root: Root | null = null;
let host: HTMLElement | null = null;

const setMedia = (wide: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: wide && q.includes('min-width'), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
};

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  await openUserDb('plan-chapter-unplanned-test');
  await preloadEditors(['teethPlan']);
}, 120_000);
afterAll(() => deleteUserDb('plan-chapter-unplanned-test'));
beforeEach(async () => {
  setCycle(true);
  setMedia(true);
  await i18n.changeLanguage('en');
  applyDir('en');
  localStorage.removeItem('cc.dotsNote');
  useDotsNote.setState({ dismissed: false });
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
  useLinkSteps.setState({ id: null });
  setCycle(null);
  localStorage.removeItem('cc.dotsNote');
  applyDir('en');
  setMedia(false);
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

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
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 40))));
const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const clean = (s: string | null | undefined) => (s ?? '').replace(/[⁦⁩]/g, '').replace(/\s+/g, ' ').trim();
const click = async (el: Element | null | undefined) => {
  await act(async () => void (el as HTMLElement | undefined)?.click());
  await settle();
};
const rowWith = (text: string) => $$('[data-problem-row]').find((r) => clean(r.textContent).includes(text))!;
const menuItems = () => $$('[role="menuitem"]');
async function openMenuOf(row: Element) {
  const trigger = row.querySelector('[data-unplanned-menu]')!;
  await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true })));
  await settle();
}
const itemNamed = (text: string) => menuItems().find((m) => clean(m.textContent) === text)!;
const coverage = () => clean($('[data-coverage]')?.textContent);

/** An orthodontic case: "Spacing" and "Crowding" (problems without a tooth), a missing tooth (a problem on a tooth), and a step "Space closure" the dentist typed. */
function seed() {
  openCase('ortho');
  useEditor.getState().update((d) => {
    d.problem['2'] = [{ text: 'Spacing', hl: false }, { text: 'Crowding', hl: false }];
    d.steps = { ...d.steps, '0': [{ text: 'Space closure', hl: false }] };
  });
  writeTool('teeth', chartOf({ '36': ['missing'] }));
}

describe('the menu of a problem that waits for a treatment', () => {
  beforeEach(seed);

  it('has the three choices, in a 44 px button, on a problem with and without a tooth', async () => {
    await mount();
    const trigger = rowWith('Spacing').querySelector<HTMLElement>('[data-unplanned-menu]')!;
    expect(trigger.className).toContain('size-11');
    await openMenuOf(rowWith('Spacing'));
    expect(menuItems().map((m) => clean(m.textContent))).toEqual(['Not treating this', 'Treated by steps already planned…', 'Remove from the list']);
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await settle();
    await openMenuOf(rowWith('Missing'));
    expect(menuItems().map((m) => clean(m.textContent))).toContain('Not treating this');
  });

  it('"Not treating this": the problem turns calm, leaves the counts, and "Undo" brings it back', async () => {
    await mount();
    expect(coverage()).toContain('0 of 3 problems have a treatment');
    await openMenuOf(rowWith('Spacing'));
    await click(itemNamed('Not treating this'));
    const row = rowWith('Spacing');
    expect(clean(row.querySelector('[data-not-treated]')?.textContent)).toMatch(/^Not treated.*Undo$/);
    expect(row.querySelector('[data-unplanned-menu]')).toBeNull();
    expect(row.querySelector('[data-plan-other]')).toBeNull();
    expect(row.className).not.toContain('warn');
    expect(coverage()).toContain('0 of 2 problems have a treatment');
    expect(clean($('[data-plan-next]')?.textContent)).toContain('2 problems still need a treatment');
    await click(row.querySelector('[data-not-treated-undo]'));
    expect(rowWith('Spacing').querySelector('[data-not-treated]')).toBeNull();
    expect(coverage()).toContain('0 of 3 problems have a treatment');
  });

  it('"Not treating this" on a problem with a tooth: calm too, no warning, the tooth problem is out of the count', async () => {
    await mount();
    await openMenuOf(rowWith('Missing'));
    await click(itemNamed('Not treating this'));
    const row = rowWith('Missing');
    expect(row.querySelector('[data-not-treated]')).not.toBeNull();
    expect(row.querySelector('[data-not-planned]')).toBeNull();
    expect(row.querySelector('[data-plan-it]')).toBeNull();
    expect(coverage()).toContain('0 of 2 problems have a treatment');
    await click(row.querySelector('[data-not-treated-undo]'));
    expect(rowWith('Missing').querySelector('[data-plan-it]')).not.toBeNull();
  });

  it('"Remove from the list": the problem leaves the diagnosis and the plan, and one undo of the editor brings it back', async () => {
    await mount();
    await openMenuOf(rowWith('Crowding'));
    await click(itemNamed('Remove from the list'));
    expect($$('[data-problem-row]').some((r) => clean(r.textContent).includes('Crowding'))).toBe(false);
    expect(current().problem['2']!.map((t) => t.text)).not.toContain('Crowding');
    expect(current().problem['2']!.map((t) => t.text)).toContain('Spacing');
    expect(coverage()).toContain('0 of 2 problems have a treatment');
    await act(async () => void useEditor.getState().undo());
    await settle();
    expect(rowWith('Crowding')).toBeDefined();
  });

  it('"Treated by steps already planned…": pick an existing step; the problem counts as planned, no step is made, and the step says it is for it', async () => {
    await mount();
    const stepsBefore = JSON.stringify(current().steps);
    await openMenuOf(rowWith('Spacing'));
    await click(itemNamed('Treated by steps already planned…'));
    const dlg = $('[data-link-steps]')!;
    expect(dlg).not.toBeNull();
    const stepBtn = dlg.querySelector<HTMLButtonElement>('[data-link-step]')!;
    expect(clean(stepBtn.textContent)).toContain('Space closure');
    expect(stepBtn.getAttribute('aria-pressed')).toBe('false');
    await click(stepBtn);
    expect(dlg.querySelector('[data-link-step]')!.getAttribute('aria-pressed')).toBe('true');
    // the step now names the problem, with its dot
    expect(clean(dlg.querySelector('[data-step-for]')?.textContent)).toContain('Spacing');
    expect(dlg.querySelector('[data-step-for] [data-problem-dot]')).not.toBeNull();
    await click($('[data-link-steps-done]'));
    expect($('[data-link-steps]')).toBeNull();
    expect(JSON.stringify(current().steps)).toBe(stepsBefore);
    expect(clean(rowWith('Spacing').querySelector('[data-other-planned]')?.textContent)).toContain('Planned: Space closure');
    expect(coverage()).toContain('1 of 3 problems have a treatment');
    // the colours begin: the line that explains the dots shows, and stays away once dismissed
    const note = $('[data-dots-note]')!;
    expect(clean(note.textContent)).toBe('Each problem has its own colour. A step wears the colour of the problem it treats.');
    await click(note.querySelector('[data-dots-note-close]'));
    expect($('[data-dots-note]')).toBeNull();
    expect(localStorage.getItem('cc.dotsNote')).toBe('off');
  });

  it('a problem with no treatment wears a hollow ring, never a colour; the dots always have the problem\'s name beside them and as their title', async () => {
    await mount();
    const dots = $$('[data-problem-dot]');
    expect(dots.length).toBeGreaterThan(0);
    expect(dots.every((d) => d.getAttribute('data-problem-dot') === 'none')).toBe(true);
    for (const row of $$('[data-problem-row]')) {
      const dot = row.querySelector('[data-problem-dot]');
      if (!dot) continue;
      expect(dot.getAttribute('title')).toBeTruthy();
      expect(clean(row.textContent)).toContain(dot.getAttribute('title')!.replace(/:.*$/, ''));
    }
    // nothing is coloured yet, so there is nothing to explain
    expect($('[data-dots-note]')).toBeNull();
  });
});

describe('in Arabic', () => {
  beforeEach(async () => {
    seed();
    await i18n.changeLanguage('ar');
    applyDir('ar');
  });

  it('the menu, the calm "not treated" line and the window of steps are in Arabic and run right to left', async () => {
    await mount();
    expect(document.documentElement.dir).toBe('rtl');
    await openMenuOf(rowWith('Spacing'));
    expect(menuItems().map((m) => clean(m.textContent))).toEqual(['لن أعالج هذه المشكلة', 'تعالجها خطوات مخطَّطة بالفعل…', 'إزالة من القائمة']);
    await click(itemNamed('لن أعالج هذه المشكلة'));
    expect(clean(rowWith('Spacing').querySelector('[data-not-treated]')?.textContent)).toMatch(/^لن تُعالج.*تراجع$/);
    await click(rowWith('Spacing').querySelector('[data-not-treated-undo]'));
    await openMenuOf(rowWith('Spacing'));
    await click(itemNamed('تعالجها خطوات مخطَّطة بالفعل…'));
    expect(clean($('[data-link-steps]')?.textContent)).toContain('اضغط على الخطوات التي تعالج هذه المشكلة فعلًا');
    await click($('[data-link-step]'));
    await click($('[data-link-steps-done]'));
    expect(clean($('[data-dots-note]')?.textContent)).toBe('لكل مشكلة لونها الخاص، وتحمل الخطوة لون المشكلة التي تعالجها.');
  });
});
