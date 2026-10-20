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
import { DiagnoseStep } from './DiagnoseStep';
import { PlanChapter } from './PlanChapter';

/**
 * Each problem wears one colour dot, by its place in the problem list: the same dot in Diagnose and in Plan (and under the steps in Track), so a step can be matched with its problem by eye.
 * A finding is not a problem and has no dot; the words are always beside the dot.
 */
vi.setConfig({ testTimeout: 30000 });
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await openUserDb('problem-dots-test');
  await preloadEditors(['teethPlan']);
}, 120_000);
afterAll(() => deleteUserDb('problem-dots-test'));
beforeEach(async () => {
  setCycle(true);
  window.matchMedia = ((q: string) => ({ matches: q.includes('min-width'), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
  await i18n.changeLanguage('en');
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:ui');
  URL.revokeObjectURL = vi.fn();
  openCase('prostho');
  writeTool('teeth', chartOf({ '36': ['missing'], '16': ['caries.initial'] }));
  useEditor.getState().update((d) => {
    d.problem['1'] = [...(d.problem['1'] ?? []), { text: 'Bruxism', hl: false }];
  });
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
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter initialEntries={[`/cases/${current().id}/x`]}><Routes><Route path="/cases/:id/:step?" element={node} /></Routes></MemoryRouter>));
  await act(async () => void (await new Promise((r) => setTimeout(r, 40))));
}
const $$ = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const clean = (s: string | null | undefined) => (s ?? '').replace(/[⁦⁩]/g, '').replace(/\s+/g, ' ').trim();

describe('the dot in front of each problem', () => {
  it('Diagnose: each problem has its dot in list order, the words stay beside it', async () => {
    await mount(<DiagnoseStep clinical={null} />);
    const rows = $$('[data-problem-point][data-kind="problem"]');
    expect(rows.length).toBeGreaterThanOrEqual(3);
    const dots = rows.map((r) => r.querySelector('[data-problem-dot]')?.getAttribute('data-problem-dot'));
    expect(dots).toEqual(rows.map((_, i) => String(i + 1)));
    for (const r of rows) expect(clean(r.querySelector('[data-problem-name]')!.textContent)).not.toBe('');
  });

  it('Plan: the same dots, in front of the problem, on the rows with teeth and on the others', async () => {
    await mount(<PlanChapter />);
    const rows = $$('[data-problem-row]');
    expect(rows.length).toBeGreaterThanOrEqual(3);
    const dots = rows.map((r) => r.querySelector('[data-problem-dot]')?.getAttribute('data-problem-dot'));
    expect(dots.every(Boolean)).toBe(true);
    // the colour of "Bruxism" is the same in the two chapters
    const plan = new Map(rows.map((r) => [clean(r.textContent).includes('Bruxism') ? 'Bruxism' : r.getAttribute('data-problem-row'), r.querySelector('[data-problem-dot]')!.getAttribute('data-problem-dot')]));
    const planBruxism = plan.get('Bruxism');
    act(() => root?.unmount());
    host?.remove();
    await mount(<DiagnoseStep clinical={null} />);
    const bruxism = $$('[data-problem-point]').find((li) => clean(li.querySelector('[data-problem-name]')?.textContent) === 'Bruxism')!;
    expect(bruxism.querySelector('[data-problem-dot]')!.getAttribute('data-problem-dot')).toBe(planBruxism);
  });

  it('a finding has no dot', async () => {
    useEditor.getState().update((d) => {
      d.pointKinds = { v: 1, k: { 'c:bruxism': 'f' } };
    });
    await mount(<DiagnoseStep clinical={null} />);
    const bruxism = $$('[data-problem-point]').find((li) => clean(li.querySelector('[data-problem-name]')?.textContent) === 'Bruxism')!;
    expect(bruxism.getAttribute('data-kind')).toBe('finding');
    expect(bruxism.querySelector('[data-problem-dot]')).toBeNull();
  });
});
