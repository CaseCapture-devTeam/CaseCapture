import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { ConfirmHost, ToastHost, dismissAllConfirms } from '@/ui/overlays';
import type { CaseRecord } from '@/domain/types';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { applyPlanItem, parseToothPlan, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { commitPlanChart } from '@/features/specialties/widgets/teeth/planSuggest';
import { blankCase } from '../repo';
import { JourneyStep } from './JourneyStep';

vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), trackJourneyStepTeeth: vi.fn(), trackJourneyMark: vi.fn() }));
vi.mock('@/features/specialist/api', () => ({ searchDentists: vi.fn(), sendStageNotice: vi.fn() }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  userId = `journey-plan-steps-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(async () => {
  dismissAllConfirms();
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
});

const sp = getSpecialty('ortho'); // phases: Initial, In progress, Finishing
const plan = (items: Array<[string, string[]]>): ToothPlanData => items.reduce((p, [item, teeth]) => applyPlanItem(p, teeth, item, true, BUILTIN_TREE), { formatVersion: 1, teeth: {} } as ToothPlanData);
function newCase(items: Array<[string, string[]]> | null): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }], '1': [{ text: 'Space closure', hl: false }] };
  if (items) c.widgets = { teethPlan: plan(items) };
  return c;
}
async function show(c: CaseRecord) {
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <>
        <JourneyStep />
        <ConfirmHost />
        <ToastHost />
      </>,
    ),
  );
  await settle();
}
const settle = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const store = () => useEditor.getState().c!;
const stageEl = (id: string) => host!.querySelector<HTMLElement>(`[data-stage="${id}"]`)!;
const strip = () => host!.querySelector<HTMLElement>('[data-plan-steps]');
const tap = (b: Element | undefined | null) => act(async () => void (b as HTMLElement).click());
const chipBtn = (optionId: string) => host!.querySelector<HTMLButtonElement>(`[data-plan-step="${optionId}"] button[aria-pressed]`)!;
const PLAN: Array<[string, string[]]> = [['extraction', ['18', '28']], ['crown.zirconia', ['16', '26']]];

describe('JourneyStep: steps from your plan', () => {
  it('shows the strip between the top card and the first stage for a case with a plan chart, and not without one', async () => {
    await show(newCase(PLAN));
    expect(strip()).not.toBeNull();
    const first = host!.querySelector('[data-stage]')!;
    expect(strip()!.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => root!.unmount());
    host!.remove();
    root = null;
    await show(newCase(null));
    expect(strip()).toBeNull();
  });

  it('a tap adds the step to the right stage card with its teeth line, and scrolls there', async () => {
    await show(newCase(PLAN));
    await tap(chipBtn('crown.zirconia'));
    await settle(120);
    expect([...stageEl('p:2').querySelectorAll('[data-chip-status]')].length).toBe(1);
    expect(stageEl('p:2').textContent).toContain('Crown · zirconia');
    const teeth = stageEl('p:2').querySelector('[data-step-teeth]');
    expect(teeth).not.toBeNull();
    expect(teeth!.textContent).toContain('16');
    expect(teeth!.textContent).toContain('26');
    expect(stageEl('p:0').textContent).not.toContain('Crown · zirconia');
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(strip()!.querySelector('[data-plan-step="crown.zirconia"]')!.textContent).toContain('Added · tap to remove');
  });

  it('Undo in the toast takes it back out of the card', async () => {
    await show(newCase(PLAN));
    await tap(chipBtn('extraction'));
    expect(stageEl('p:0').textContent).toContain('Extraction');
    const undo = [...document.querySelectorAll<HTMLButtonElement>('[role="status"] button')].filter((b) => b.textContent === 'Undo').pop()!;
    await tap(undo);
    await settle();
    expect(stageEl('p:0').querySelector('[data-step-teeth]')).toBeNull();
    expect(store().steps['0']).toEqual([{ text: 'Extractions', hl: false }]);
    expect(chipBtn('extraction').getAttribute('aria-pressed')).toBe('false');
  });

  it('a step added from the plan follows the chart when the teeth of the option change (one editor update, one Undo)', async () => {
    await show(newCase(PLAN));
    await tap(chipBtn('extraction'));
    const before = useEditor.getState().past.length;
    const next = applyPlanItem(parseToothPlan(store().widgets?.teethPlan, BUILTIN_TREE), ['38'], 'extraction', true, BUILTIN_TREE);
    await act(async () => commitPlanChart(next, { lang: 'en', system: 'FDI', specialtyId: 'ortho' }));
    await settle();
    expect(useEditor.getState().past.length).toBe(before + 1);
    expect(store().journey!.teeth!['p:0|extraction']).toEqual(['18', '28', '38']);
    expect(stageEl('p:0').querySelector('[data-step-teeth]')!.textContent).toContain('38');
    expect(strip()!.querySelector('[data-plan-step="extraction"]')!.textContent).toContain('38');
    // one Undo takes the chart change AND the teeth back
    act(() => useEditor.getState().undo());
    await settle();
    expect(store().journey!.teeth!['p:0|extraction']).toEqual(['18', '28']);
  });

  it('clearing the chart clears what the chart remembers but leaves the steps', async () => {
    await show(newCase(PLAN));
    await tap(chipBtn('extraction'));
    await act(async () => commitPlanChart({ ...parseToothPlan(store().widgets?.teethPlan, BUILTIN_TREE), teeth: {} }, { lang: 'en', system: 'FDI', specialtyId: 'ortho' }));
    await settle();
    expect(parseToothPlan(store().widgets?.teethPlan, BUILTIN_TREE)._steps).toBeUndefined();
    expect(store().steps['0']!.map((x) => x.text)).toEqual(['Extractions', 'Extraction']);
    expect(strip()).toBeNull();
  });

  it('reads right in Arabic', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await show(newCase(PLAN));
    expect(strip()!.textContent).toContain('من خطتك');
    expect(strip()!.textContent).not.toMatch(/\{\{|journey\./);
    await i18n.changeLanguage('en');
  });
});
