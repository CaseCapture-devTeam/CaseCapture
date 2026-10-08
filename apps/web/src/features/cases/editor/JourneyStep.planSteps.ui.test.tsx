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
const chipBtn = (optionId: string) => host!.querySelector<HTMLButtonElement>(`[data-plan-step="${optionId}"] button[data-plan-step-main]`)!;
const showBtn = (optionId: string) => host!.querySelector<HTMLButtonElement>(`[data-plan-step="${optionId}"] button[data-plan-step-show]`);
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
// How many times the page was scrolled TO A STAGE CARD (the timeline keeps its own current stage in view, which is not the page moving).
const stageScrolls = () => (Element.prototype.scrollIntoView as unknown as { mock: { contexts: Element[] } }).mock.contexts.filter((el) => el.id.startsWith('journey-stage-'));
const scrolls = () => stageScrolls().length;
const toastText = () => [...document.querySelectorAll('[role="status"]')].map((e) => e.textContent).join(' | ');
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

  it('a tap adds the step to the right stage card with its teeth line, and the page does not move', async () => {
    await show(newCase(PLAN));
    await tap(chipBtn('extraction'));
    await settle(150);
    expect([...stageEl('p:0').querySelectorAll('[data-chip-status]')].length).toBe(2);
    expect(stageEl('p:0').textContent).toContain('Extraction');
    const teeth = stageEl('p:0').querySelector('[data-step-teeth]');
    expect(teeth).not.toBeNull();
    expect(teeth!.textContent).toContain('18');
    expect(teeth!.textContent).toContain('28');
    expect(stageEl('p:2').querySelector('[data-step-teeth]')).toBeNull();
    expect(scrolls()).toBe(0);
    // the chip changes in place: added, where it went, and a Show link
    const chip = strip()!.querySelector('[data-plan-step="extraction"]')!;
    expect(chip.textContent).toContain('Added → Initial');
    expect(chip.getAttribute('data-plan-step-sure')).toBe('true');
    expect(showBtn('extraction')!.getAttribute('aria-label')).toBe('Show Initial');
    // the toast still has Undo
    expect([...document.querySelectorAll<HTMLButtonElement>('[role="status"] button')].some((b) => b.textContent === 'Undo')).toBe(true);
  });

  it('Show scrolls to the stage, and only Show does', async () => {
    await show(newCase(PLAN));
    await tap(chipBtn('extraction'));
    await settle(150);
    expect(scrolls()).toBe(0);
    await tap(showBtn('extraction'));
    await settle(150);
    expect(scrolls()).toBe(1);
    expect(stageScrolls()[0]).toBe(document.getElementById('journey-stage-p-0'));
  });

  it('a chip with no sure stage says "Choose a stage" and its tap opens the stage menu instead of adding', async () => {
    await show(newCase(PLAN));
    const li = strip()!.querySelector('[data-plan-step="crown.zirconia"]')!;
    expect(li.getAttribute('data-plan-step-sure')).toBe('false');
    expect(li.textContent).toContain('→ Choose a stage');
    await tap(chipBtn('crown.zirconia'));
    await settle();
    expect(menuItems().map((i) => i.textContent)).toEqual(['Initial', 'In progress', 'Finishing']);
    expect(store().steps['2']).toBeUndefined();
    expect(parseToothPlan(store().widgets?.teethPlan, BUILTIN_TREE)._steps).toBeUndefined();
    // picking a stage adds it there, and still does not move the page
    await tap(menuItems().find((i) => i.textContent === 'In progress'));
    await settle(150);
    expect(store().steps['1']!.map((x) => x.text)).toEqual(['Space closure', 'Crown · zirconia: 16, 26']);
    expect(stageEl('p:1').querySelector('[data-step-teeth]')!.textContent).toContain('16');
    expect(strip()!.querySelector('[data-plan-step="crown.zirconia"]')!.textContent).toContain('Added → In progress');
    expect(scrolls()).toBe(0);
  });

  it('a pointer press opens the menu of an unsure chip once (the click that follows does not toggle it again)', async () => {
    await show(newCase(PLAN));
    const b = chipBtn('crown.zirconia');
    await act(async () => void b.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
    await act(async () => void b.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true })));
    await settle();
    expect(menuItems().length).toBe(3);
  });

  const FOUR: Array<[string, string[]]> = [
    ['extraction', ['18']],
    ['orthoMove', ['11']],
    ['crown.zirconia', ['16']],
    ['restoration', ['36']],
  ];

  it('Add all adds only the sure steps, each to its own stage, in one undo step, and leaves the others marked', async () => {
    await show(newCase(FOUR));
    const all = host!.querySelector<HTMLButtonElement>('[data-plan-steps-all]')!;
    expect(all.textContent).toBe('Add all (2)');
    const depth = useEditor.getState().past.length;
    await tap(all);
    await settle(150);
    expect(useEditor.getState().past.length).toBe(depth + 1);
    expect(store().steps['0']!.map((x) => x.text)).toEqual(['Extractions', 'Extraction: 18']);
    expect(store().steps['1']!.length).toBe(2); // Space closure + the orthodontic movement
    expect(store().steps['2']).toBeUndefined();
    expect(scrolls()).toBe(0);
    for (const id of ['crown.zirconia', 'restoration']) {
      const li = strip()!.querySelector(`[data-plan-step="${id}"]`)!;
      expect(li.getAttribute('data-plan-step-sure')).toBe('false');
      expect(li.textContent).toContain('Choose a stage');
    }
    expect(host!.querySelector('[data-plan-steps-all]')).toBeNull(); // nothing sure is left
    expect(toastText()).toContain('2 steps added · 2 need a stage');
    // one Undo takes both back
    await act(async () => useEditor.getState().undo());
    await settle();
    expect(store().steps['0']).toEqual([{ text: 'Extractions', hl: false }]);
    expect(store().steps['1']).toEqual([{ text: 'Space closure', hl: false }]);
  });

  it('words a single step in the singular', async () => {
    await show(newCase([['extraction', ['18']], ['crown.zirconia', ['16']], ['restoration', ['36']]]));
    const all = host!.querySelector<HTMLButtonElement>('[data-plan-steps-all]')!;
    expect(all.textContent).toBe('Add all (1)');
    await tap(all);
    await settle(150);
    expect(toastText()).toContain('1 step added · 2 need a stage');
  });

  it('shows no Add all when no open step is sure', async () => {
    await show(newCase([['crown.zirconia', ['16']], ['restoration', ['36']], ['sealant', ['46']]]));
    expect(host!.querySelectorAll('[data-plan-step-sure="false"]').length).toBe(3);
    expect(host!.querySelector('[data-plan-steps-all]')).toBeNull();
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

  it('a tooth planned later gets a step of its own; a tooth taken off the plan leaves the step (one editor update, one Undo)', async () => {
    await show(newCase(PLAN));
    await tap(chipBtn('extraction'));
    const before = useEditor.getState().past.length;
    const next = applyPlanItem(parseToothPlan(store().widgets?.teethPlan, BUILTIN_TREE), ['38'], 'extraction', true, BUILTIN_TREE);
    await act(async () => commitPlanChart(next, { lang: 'en', system: 'FDI', specialtyId: 'ortho' }));
    await settle();
    expect(useEditor.getState().past.length).toBe(before + 1);
    // a tooth planned later is never added to the step: it is left as a suggestion of its own
    expect(store().journey!.teeth!['p:0|extraction: 18, 28']).toEqual(['18', '28']);
    expect([...strip()!.querySelectorAll('[data-plan-step="extraction"]')].map((li) => li.textContent)).toEqual([expect.stringContaining('Extraction · 18, 28'), expect.stringContaining('Extraction · 38')]);
    // taking a planned tooth off the plan takes it off the step, and the step is called by the teeth it has left (one editor update, one Undo)
    const before2 = useEditor.getState().past.length;
    const less = applyPlanItem(parseToothPlan(store().widgets?.teethPlan, BUILTIN_TREE), ['18'], 'extraction', false, BUILTIN_TREE);
    await act(async () => commitPlanChart(less, { lang: 'en', system: 'FDI', specialtyId: 'ortho' }));
    await settle();
    expect(useEditor.getState().past.length).toBe(before2 + 1);
    expect(store().steps['0']!.map((x) => x.text)).toEqual(['Extractions', 'Extraction: 28']);
    expect(store().journey!.teeth!['p:0|extraction: 28']).toEqual(['28']);
    expect(stageEl('p:0').querySelector('[data-step-teeth]')!.textContent).toContain('28');
    act(() => useEditor.getState().undo());
    await settle();
    expect(store().steps['0']!.map((x) => x.text)).toEqual(['Extractions', 'Extraction: 18, 28']);
    expect(store().journey!.teeth!['p:0|extraction: 18, 28']).toEqual(['18', '28']);
  });

  it('clearing the chart clears what the chart remembers and takes out the steps nothing was done to', async () => {
    await show(newCase(PLAN));
    await tap(chipBtn('extraction'));
    await act(async () => commitPlanChart({ ...parseToothPlan(store().widgets?.teethPlan, BUILTIN_TREE), teeth: {} }, { lang: 'en', system: 'FDI', specialtyId: 'ortho' }));
    await settle();
    expect(parseToothPlan(store().widgets?.teethPlan, BUILTIN_TREE)._steps).toBeUndefined();
    // no tooth is planned any more: the step nothing was done to goes with it
    expect(store().steps['0']!.map((x) => x.text)).toEqual(['Extractions']);
    expect(strip()).toBeNull();
  });

  it('reads right in Arabic', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await show(newCase(PLAN));
    expect(strip()!.textContent).toContain('من خطتك');
    expect(strip()!.textContent).toContain('اختر المرحلة');
    expect(strip()!.textContent).not.toMatch(/\{\{|journey\./);
    await tap(chipBtn('extraction'));
    await settle(150);
    const chip = strip()!.querySelector('[data-plan-step="extraction"]')!;
    expect(chip.textContent).toContain('أُضيفت ←');
    expect(showBtn('extraction')!.textContent).toBe('عرض');
    expect(showBtn('extraction')!.getAttribute('aria-label')).toMatch(/^عرض /);
    expect(scrolls()).toBe(0);
    await i18n.changeLanguage('en');
  });

  it('words the Add all toast in Arabic, with the leftover note', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await show(newCase(FOUR));
    expect(host!.querySelector('[data-plan-steps-all]')!.textContent).toBe('أضف الكل (2)');
    await tap(host!.querySelector('[data-plan-steps-all]'));
    await settle(150);
    const text = toastText() ?? '';
    expect(text).toContain('أُضيفت خطوتان');
    expect(text).toContain('خطوتان تحتاجان إلى مرحلة');
    expect(text).not.toMatch(/\{\{|journey\./);
    await i18n.changeLanguage('en');
  });
});
