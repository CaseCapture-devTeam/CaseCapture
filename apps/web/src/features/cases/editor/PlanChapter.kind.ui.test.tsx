import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { useEditor } from '@/app/stores';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { preloadEditors } from '@/features/specialties/widgets/editors';
import { usePlanChartAsk } from '@/features/specialties/widgets/teeth/planChartAsk';
import { chartOf, current, openCase, setCycle, writeTool } from '../cycle/cycle.testkit';
import { PlanChapter } from './PlanChapter';

/** Only PROBLEMS wait for a treatment: a finding has no status, is in no count, and sits in a folded "Findings · N" line with a one-tap "Make it a problem". */
vi.setConfig({ testTimeout: 30000 });
let root: Root | null = null;
let host: HTMLElement | null = null;

const setMedia = (wide: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: wide && q.includes('min-width'), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
};

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await openUserDb('plan-chapter-kind-test');
  await preloadEditors(['teethPlan']);
}, 120_000);
afterAll(() => deleteUserDb('plan-chapter-kind-test'));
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
const flip = (key: string, kind: 'f' | 'p') =>
  useEditor.getState().update((d) => {
    d.pointKinds = { v: 1, k: { ...(d.pointKinds?.k ?? {}), [key]: kind } };
  });

/** An orthodontic case: two tooth problems, "Spacing" (a problem without a tooth), "Straight profile" (a finding). */
function seed() {
  openCase('ortho');
  useEditor.getState().update((d) => {
    d.problem['2'] = [{ text: 'Spacing', hl: false }];
    d.problem['3'] = [{ text: 'Straight profile', hl: false }];
  });
  writeTool('teeth', chartOf({ '36': ['missing'], '16': ['caries.initial'] }));
}

describe('the Plan page counts problems only', () => {
  beforeEach(seed);

  it('the findings are not in the problem rows, nor in "Other problems", nor in the strip; they are in a folded "Findings · 1" line', async () => {
    await mount();
    expect($$('[data-problem-row]').map((r) => clean(r.textContent))).not.toContain('Straight profile');
    expect(clean($('[data-other-problems]')?.textContent)).toContain('Spacing');
    expect(clean($('[data-other-problems]')?.textContent)).not.toContain('Straight profile');
    const fold = $('[data-findings]')!;
    expect(clean($('[data-findings-toggle]')?.textContent)).toBe('Findings · 1');
    expect(fold.getAttribute('data-open')).toBe('false');
    expect($('[data-findings-list]')).toBeNull();
    expect(clean($('[data-plan-next]')?.textContent)).toContain('3 problems still need a treatment');
    expect(clean($('[data-coverage]')?.textContent)).toContain('0 of 3 problems have a treatment');
  });

  it('opens on a tap and lists each finding quietly with "Make it a problem"', async () => {
    await mount();
    await click($('[data-findings-toggle]'));
    expect($('[data-findings]')!.getAttribute('data-open')).toBe('true');
    expect($('[data-findings-toggle]')!.getAttribute('aria-expanded')).toBe('true');
    const rows = $$('[data-finding-row]');
    expect(rows).toHaveLength(1);
    expect(clean(rows[0]!.textContent)).toContain('Straight profile');
    const btn = rows[0]!.querySelector<HTMLButtonElement>('[data-make-problem]')!;
    expect(clean(btn.textContent)).toBe('Make it a problem');
    expect(btn.className).toContain('min-h-11');
  });

  it('"Make it a problem" is one undo step and moves the point out of the fold into "Other problems"', async () => {
    await mount();
    await click($('[data-findings-toggle]'));
    const steps = useEditor.getState().past.length;
    await click($('[data-make-problem]'));
    expect(useEditor.getState().past.length).toBe(steps + 1);
    expect(current().pointKinds).toEqual({ v: 1, k: { 'c:straight profile': 'p' } });
    expect($('[data-findings]')).toBeNull();
    expect(clean($('[data-other-problems]')?.textContent)).toContain('Straight profile');
    await act(async () => useEditor.getState().undo());
    await settle();
    expect(current().pointKinds).toBeUndefined();
    expect($('[data-findings]')).not.toBeNull();
  });

  it('a tooth item flipped to a finding gets no status and leaves the counts; flipped back it waits again', async () => {
    await mount();
    expect(clean($('[data-plan-next]')?.textContent)).toContain('3 problems still need a treatment');
    await act(async () => void flip('i:teeth|missing', 'f'));
    await settle();
    expect(clean($('[data-plan-next]')?.textContent)).toContain('2 problems still need a treatment');
    expect(clean($('[data-coverage]')?.textContent)).toContain('0 of 2 problems have a treatment');
    expect($$('[data-problem-row]').some((r) => clean(r.textContent).includes('Missing'))).toBe(false);
    expect(clean($('[data-findings-toggle]')?.textContent)).toBe('Findings · 2');
    await act(async () => void flip('i:teeth|missing', 'p'));
    await settle();
    expect(clean($('[data-plan-next]')?.textContent)).toContain('3 problems still need a treatment');
  });

  it('with nothing but findings there is no strip and no progress bar, only the folded line', async () => {
    await mount();
    await act(async () => {
      flip('i:teeth|missing', 'f');
      flip('i:teeth|caries.initial', 'f');
      flip('c:spacing', 'f');
    });
    await settle();
    expect($('[data-plan-next]')).toBeNull();
    expect($('[data-coverage]')).toBeNull();
    expect(clean($('[data-findings-toggle]')?.textContent)).toBe('Findings · 4');
  });
});

describe('in Arabic', () => {
  beforeEach(async () => {
    seed();
    await i18n.changeLanguage('ar');
    applyDir('ar');
  });
  it('the folded line and its button are worded in Arabic', async () => {
    await mount();
    expect(clean($('[data-findings-toggle]')?.textContent)).toBe('الملاحظات · 1');
    await click($('[data-findings-toggle]'));
    expect(clean($('[data-make-problem]')?.textContent)).toBe('اجعلها مشكلة');
  });
});
