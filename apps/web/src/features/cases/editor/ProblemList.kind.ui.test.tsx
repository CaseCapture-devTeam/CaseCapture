import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { useEditor } from '@/app/stores';
import { closeUserDb, openUserDb } from '@/storage/db';
import { chartOf, current, openCase, resetPlanFold, setCycle, writeTool } from '../cycle/cycle.testkit';
import { DiagnoseStep } from './DiagnoseStep';

/** The dot of every row of the Diagnose list: a filled dot is a problem, a hollow ring is a finding, one tap flips it and the row stays where it is. */
vi.setConfig({ testTimeout: 20000 });
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  setCycle(true);
  resetPlanFold();
  await i18n.changeLanguage('en');
  await openUserDb('problem-list-kind-test');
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
  document.body.innerHTML = '';
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  setCycle(null);
  applyDir('en');
  vi.restoreAllMocks();
});

async function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <DiagnoseStep clinical={null} />
      </MemoryRouter>,
    ),
  );
}
const $$ = <T extends Element = HTMLElement>(sel: string) => [...host!.querySelectorAll<T>(sel)];
const clean = (s: string | null | undefined) => (s ?? '').replace(/[⁦⁩]/g, '').replace(/\s+/g, ' ').trim();
const click = (el: Element | null | undefined) => act(async () => void (el as HTMLElement | undefined)?.click());
const names = () => $$('[data-problem-name] bdi').map((n) => clean(n.textContent));
const rowOf = (name: string) => $$('[data-problem-point]').find((li) => clean(li.querySelector('[data-problem-name] bdi')?.textContent) === name)!;
const toggleOf = (name: string) => rowOf(name).querySelector<HTMLButtonElement>('[data-kind-toggle]')!;
const openMenu = (name: string) => act(async () => void rowOf(name).querySelector('[data-problem-menu]')!.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true })));
const menuItem = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === label);

/** An orthodontic case: "Straight profile" (a finding by the app's guess), "Convex profile" and "Spacing" (problems), and two tooth items. */
function seed() {
  openCase('ortho');
  useEditor.getState().update((d) => {
    d.problem['2'] = [{ text: 'Spacing', hl: false }];
    d.problem['3'] = [
      { text: 'Straight profile', hl: false },
      { text: 'Convex profile', hl: false },
    ];
  });
  writeTool('teeth', chartOf({ '36': ['missing'], '16': ['caries.initial'] }));
}

describe('the dot', () => {
  beforeEach(seed);

  it('every row has ONE 44 px toggle: pressed and "Problem. Mark as a finding" for a problem, not pressed and "Finding. Mark as a problem" for a finding', async () => {
    await mount();
    for (const li of $$('[data-problem-point]')) expect(li.querySelectorAll('[data-kind-toggle]')).toHaveLength(1);
    expect(toggleOf('Straight profile').getAttribute('aria-pressed')).toBe('false');
    expect(toggleOf('Straight profile').getAttribute('aria-label')).toBe('Finding. Mark as a problem');
    expect(toggleOf('Convex profile').getAttribute('aria-pressed')).toBe('true');
    expect(toggleOf('Convex profile').getAttribute('aria-label')).toBe('Problem. Mark as a finding');
    expect(toggleOf('Missing').getAttribute('aria-pressed')).toBe('true');
    for (const li of $$('[data-problem-point]')) expect(li.querySelector('[data-kind-toggle]')!.className).toContain('size-11');
    // the toggle is described by the name of its row
    const t = toggleOf('Spacing');
    expect(document.getElementById(t.getAttribute('aria-describedby')!)?.textContent).toContain('Spacing');
  });

  it('a filled dot is a problem and a hollow ring is a finding, and a finding reads quieter (normal weight, softer ink)', async () => {
    await mount();
    const dot = (n: string) => toggleOf(n).querySelector('span')!;
    expect(dot('Convex profile').className).toContain('bg-accent');
    expect(dot('Straight profile').className).toContain('bg-transparent');
    expect(rowOf('Convex profile').getAttribute('data-kind')).toBe('problem');
    expect(rowOf('Straight profile').getAttribute('data-kind')).toBe('finding');
    const nameOf = (n: string) => rowOf(n).querySelector('[data-problem-name]')!.className;
    expect(nameOf('Convex profile')).toContain('font-semibold');
    expect(nameOf('Straight profile')).toContain('font-normal');
    expect(nameOf('Straight profile')).toContain('text-ink-2');
  });

  it('one tap flips it, writes an explicit choice, and the row does not move; a second tap flips back', async () => {
    await mount();
    const before = names();
    await click(toggleOf('Straight profile'));
    expect(names()).toEqual(before);
    expect(current().pointKinds).toEqual({ v: 1, k: { 'c:straight profile': 'p' } });
    expect(toggleOf('Straight profile').getAttribute('aria-pressed')).toBe('true');
    expect(toggleOf('Straight profile').getAttribute('aria-label')).toBe('Problem. Mark as a finding');
    await click(toggleOf('Straight profile'));
    expect(names()).toEqual(before);
    expect(current().pointKinds).toEqual({ v: 1, k: { 'c:straight profile': 'f' } });
    // a tooth item can be a finding too
    await click(toggleOf('Missing'));
    expect(current().pointKinds!.k['i:teeth|missing']).toBe('f');
    expect(names()).toEqual(before);
  });

  it('is ONE undo step', async () => {
    await mount();
    const steps = useEditor.getState().past.length;
    await click(toggleOf('Convex profile'));
    expect(useEditor.getState().past.length).toBe(steps + 1);
    expect(current().pointKinds?.k['c:convex profile']).toBe('f');
    await act(async () => useEditor.getState().undo());
    expect(current().pointKinds).toBeUndefined();
    expect(toggleOf('Convex profile').getAttribute('aria-pressed')).toBe('true');
  });

  it('the same action is in the "…" menu, worded for what it will do', async () => {
    await mount();
    await openMenu('Straight profile');
    expect(menuItem('Mark as a problem')).toBeDefined();
    expect(menuItem('Mark as a finding')).toBeUndefined();
    await click(menuItem('Mark as a problem'));
    expect(current().pointKinds?.k['c:straight profile']).toBe('p');
    await openMenu('Convex profile');
    expect(menuItem('Mark as a finding')).toBeDefined();
  });

  it('the controls stay on one line at 360 px: toggle, words, camera, star and menu are one non-wrapping row of 44 px buttons; only the words may wrap', async () => {
    await mount();
    for (const li of $$('[data-problem-point]')) {
      const row = li.querySelector('[data-kind-toggle]')!.parentElement!;
      expect(row.className).toContain('flex');
      expect(row.className).not.toContain('flex-wrap');
      for (const sel of ['[data-kind-toggle]', '[data-point-camera]', '[data-key-star]', '[data-problem-menu]']) {
        const el = li.querySelector(sel)!;
        expect(el.parentElement, sel).toBe(row);
        expect(el.className, sel).toContain('shrink-0');
      }
      const words = li.querySelector('[data-problem-name]')!.parentElement!;
      expect(words.className).toContain('min-w-0');
      expect(words.className).toContain('flex-wrap');
    }
    // the teeth badge sits with the words (so it wraps with them instead of squeezing the name)
    const badge = rowOf('Missing').querySelector('[data-problem-teeth]')!;
    expect(badge.parentElement).toBe(rowOf('Missing').querySelector('[data-problem-name]')!.parentElement);
  });
});

describe('in Arabic', () => {
  beforeEach(async () => {
    seed();
    await i18n.changeLanguage('ar');
    applyDir('ar');
  });

  it('has the words in Arabic and the toggle at the start edge of the row', async () => {
    await mount();
    const t = $$<HTMLButtonElement>('[data-kind-toggle]');
    const labels = new Set(t.map((b) => b.getAttribute('aria-label')));
    expect(labels).toEqual(new Set(['مشكلة. اجعلها ملاحظة', 'ملاحظة. اجعلها مشكلة']));
    expect(document.documentElement.dir).toBe('rtl');
    // the first thing in the row is the toggle: in a right-to-left page that is the right-hand edge, with no left/right class
    for (const li of $$('[data-problem-point]')) {
      expect(li.querySelector('[data-kind-toggle]')!.parentElement!.firstElementChild).toBe(li.querySelector('[data-kind-toggle]'));
      expect(li.innerHTML).not.toMatch(/\b(ml|mr|pl|pr|left|right)-/);
    }
    await click(t.find((b) => b.getAttribute('aria-label') === 'ملاحظة. اجعلها مشكلة'));
    expect(Object.values(current().pointKinds!.k)).toEqual(['p']);
  });
});
