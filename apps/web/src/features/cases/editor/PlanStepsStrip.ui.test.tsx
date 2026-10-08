import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { ToastHost } from '@/ui/overlays';
import type { CaseRecord } from '@/domain/types';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { applyPlanItem, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { blankCase } from '../repo';
import { cycleMark, deriveJourney, setStepTeeth } from '../journey';
import { PlanStepsStrip } from './PlanStepsStrip';

vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), trackJourneyStepTeeth: vi.fn() }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const go = vi.fn();

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `plan-steps-strip-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  go.mockReset();
});
afterEach(async () => {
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
function newCase(items: Array<[string, string[]]> | null, over: Partial<CaseRecord> = {}): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Scaling', hl: false }] };
  if (items) c.widgets = { teethPlan: plan(items) };
  return Object.assign(c, over);
}

function Harness() {
  const c = useEditor((s) => s.c)!;
  return <PlanStepsStrip stages={deriveJourney(c, sp).stages} onGo={go} />;
}
async function show(c: CaseRecord) {
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <>
        <Harness />
        <ToastHost />
      </>,
    ),
  );
  await settle();
  return c;
}
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const store = () => useEditor.getState().c!;
const strip = () => host!.querySelector<HTMLElement>('[data-plan-steps]');
const chip = (optionId: string) => host!.querySelector<HTMLElement>(`[data-plan-step="${optionId}"]`)!;
const mainBtn = (optionId: string) => chip(optionId).querySelector<HTMLButtonElement>('button[data-plan-step-main]')!;
const byLabel = (root: ParentNode, re: RegExp) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => re.test(b.getAttribute('aria-label') ?? ''))!;
const tap = (b: Element | undefined | null) => act(async () => void (b as HTMLElement).click());
const toasts = () => [...document.querySelectorAll('[role="status"]')].map((x) => x.textContent ?? '');
const stepsOf = (id: string) => deriveJourney(store(), sp).stages.find((s) => s.id === id)!.steps;
/** The newest Undo button (a toast of an earlier test may still be on screen: the toast list is global). */
const lastUndo = () => [...document.querySelectorAll<HTMLButtonElement>('[role="status"] button')].filter((b) => b.textContent === 'Undo').pop()!;
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];

const PLAN: Array<[string, string[]]> = [['extraction', ['18', '28']], ['crown.zirconia', ['16', '26']]];

describe('PlanStepsStrip: showing', () => {
  it('appears for a case with a plan chart and not without one', async () => {
    await show(newCase(PLAN));
    expect(strip()).not.toBeNull();
    expect(strip()!.textContent).toContain('From your plan');
    expect(strip()!.textContent).toContain('One tap adds the step with its teeth.');
  });

  it('is not there without a plan chart, with an empty one, or with only "Other"', async () => {
    await show(newCase(null));
    expect(strip()).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    root = null;
    await show(newCase([['other', ['11']]]));
    expect(strip()).toBeNull();
  });

  it('shows one chip per planned option with its teeth and the stage it is suggested for', async () => {
    await show(newCase(PLAN));
    expect(chip('extraction').textContent).toContain('Extraction · 18, 28');
    expect(chip('extraction').textContent).toContain('→ Initial');
    expect(chip('crown.zirconia').textContent).toContain('Crown · zirconia · 16, 26');
    // nothing in an orthodontic case names a crown for sure: the chip asks
    expect(chip('crown.zirconia').textContent).toContain('→ Choose a stage');
  });

  it('gives every control a clear name and keeps the three buttons of a chip separately focusable', async () => {
    await show(newCase(PLAN));
    const labels = [...chip('extraction').querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
    expect(labels).toEqual(['Add Extraction, teeth 18, 28, to Initial', 'Add Extraction to another stage', 'Dismiss Extraction']);
    for (const b of chip('extraction').querySelectorAll('button')) expect(b.tabIndex).toBeGreaterThanOrEqual(0);
    expect(mainBtn('extraction').getAttribute('aria-pressed')).toBe('false');
  });
});

describe('PlanStepsStrip: adding', () => {
  it('a tap adds the step to the suggested stage with its teeth, says so, and does not move the page; Show does', async () => {
    await show(newCase(PLAN));
    await tap(mainBtn('extraction'));
    expect(store().steps['0']).toEqual([{ text: 'Scaling', hl: false }, { text: 'Extraction: 18, 28', hl: false }]);
    expect(stepsOf('p:0')[1]).toMatchObject({ text: 'Extraction: 18, 28', teeth: ['18', '28'], status: 'planned' });
    expect(toasts().some((x) => x.includes('Step added to Initial') && x.includes('Undo'))).toBe(true);
    expect(go).not.toHaveBeenCalled();
    // the chip now looks added, says where, and has a Show link (the main button and Show are its only buttons)
    expect(mainBtn('extraction').getAttribute('aria-pressed')).toBe('true');
    expect(chip('extraction').textContent).toContain('Added → Initial');
    expect(chip('extraction').querySelectorAll('button')).toHaveLength(2);
    expect(byLabel(chip('extraction'), /^Remove Extraction, teeth 18, 28/)).toBeDefined();
    await tap(byLabel(chip('extraction'), /^Show Initial$/));
    expect(go).toHaveBeenCalledTimes(1);
    expect(go).toHaveBeenCalledWith('p:0');
    // it is ONE editor step
    expect(useEditor.getState().past).toHaveLength(1);
  });

  it('a chip that is not sure opens the stage menu on a tap and adds nothing until a stage is chosen', async () => {
    await show(newCase(PLAN));
    expect(chip('crown.zirconia').getAttribute('data-plan-step-sure')).toBe('false');
    expect(mainBtn('crown.zirconia').getAttribute('aria-label')).toBe('Choose a stage for Crown · zirconia, teeth 16, 26');
    await tap(mainBtn('crown.zirconia'));
    await settle();
    expect(menuItems().map((i) => i.textContent)).toEqual(['Initial', 'In progress', 'Finishing']);
    expect(store().steps['2']).toBeUndefined();
    expect(useEditor.getState().past).toHaveLength(0);
    await tap(menuItems().find((i) => i.textContent === 'Finishing'));
    await settle();
    expect(store().steps['2']).toEqual([{ text: 'Crown · zirconia: 16, 26', hl: false }]);
    expect(stepsOf('p:2')[0]!.teeth).toEqual(['16', '26']);
    expect(go).not.toHaveBeenCalled();
    expect(chip('crown.zirconia').textContent).toContain('Added → Finishing');
  });

  it('Undo in the toast takes the step back', async () => {
    const c = await show(newCase(PLAN));
    await tap(mainBtn('extraction'));
    expect(store().steps['0']).toHaveLength(2);
    const undo = lastUndo();
    await tap(undo);
    expect(store().steps['0']).toEqual(c.steps['0']);
    expect(store().journey).toBeUndefined();
    expect(mainBtn('extraction').getAttribute('aria-pressed')).toBe('false');
  });

  it('the caret opens the case\'s stages and adds the step to the one chosen', async () => {
    await show(newCase(PLAN));
    const caret = byLabel(chip('extraction'), /another stage/);
    await act(async () => {
      caret.focus();
      caret.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await settle();
    expect(menuItems().map((i) => i.textContent)).toEqual(['Initial', 'In progress', 'Finishing']);
    expect(document.body.textContent).toContain('Add to which stage?');
    await tap(menuItems().find((i) => i.textContent === 'In progress'));
    await settle();
    expect(store().steps['1']).toEqual([{ text: 'Extraction: 18, 28', hl: false }]);
    expect(stepsOf('p:1')[0]!.teeth).toEqual(['18', '28']);
    expect(toasts().some((x) => x.includes('Step added to In progress'))).toBe(true);
    expect(go).not.toHaveBeenCalled();
  });

  it('a chip added once is not added twice, and a chip with exactly that wording in the stage is reused', async () => {
    await show(newCase(PLAN, { steps: { '0': [{ text: 'Extraction: 18, 28', hl: false }] } }));
    await tap(mainBtn('extraction'));
    expect(store().steps['0']).toEqual([{ text: 'Extraction: 18, 28', hl: false }]);
    expect(stepsOf('p:0')[0]!.teeth).toEqual(['18', '28']);
  });

  it('never joins a step of the same treatment: the new one is worded with its teeth beside it', async () => {
    await show(newCase(PLAN, { steps: { '0': [{ text: 'Extraction', hl: false }] } }));
    await tap(mainBtn('extraction'));
    expect(store().steps['0']).toEqual([{ text: 'Extraction', hl: false }, { text: 'Extraction: 18, 28', hl: false }]);
    expect(stepsOf('p:0').map((x) => x.teeth)).toEqual([[], ['18', '28']]);
  });
});

describe('PlanStepsStrip: removing an added step', () => {
  it('a tap on the added chip takes the step out again, with Undo', async () => {
    await show(newCase(PLAN));
    await tap(mainBtn('extraction'));
    await tap(mainBtn('extraction'));
    expect(store().steps['0']).toEqual([{ text: 'Scaling', hl: false }]);
    expect(mainBtn('extraction').getAttribute('aria-pressed')).toBe('false');
    expect(toasts().some((x) => x.includes('Step removed'))).toBe(true);
    const undo = lastUndo();
    await tap(undo);
    expect(store().steps['0']).toHaveLength(2);
    expect(mainBtn('extraction').getAttribute('aria-pressed')).toBe('true');
  });

  it('a step the dentist worked on stays when it is tapped off, and the message says so', async () => {
    await show(newCase(PLAN));
    await tap(mainBtn('extraction'));
    act(() => useEditor.getState().update((d) => void (d.journey = setStepTeeth(d.journey, 'p:0', 'Extraction: 18, 28', ['18']))));
    await settle();
    await tap(mainBtn('extraction'));
    expect(store().steps['0']).toHaveLength(2);
    expect(toasts().some((x) => x.includes('The step stays'))).toBe(true);
  });

  it('a step that was ticked is history: it leaves the strip and stays in the journey', async () => {
    await show(newCase(PLAN));
    await tap(mainBtn('extraction'));
    act(() => useEditor.getState().update((d) => void (d.journey = cycleMark(d.journey, 'p:0', 'Extraction: 18, 28', 7))));
    await settle();
    // a ticked step is history: it is not shown as added any more, and its teeth are covered, so nothing is left to add or take back
    expect(chip('extraction')).toBeNull();
    expect(store().steps['0']).toHaveLength(2);
    expect(stepsOf('p:0')[1]).toMatchObject({ text: 'Extraction: 18, 28', status: 'done', teeth: ['18', '28'] });
  });
});

describe('PlanStepsStrip: dismissing', () => {
  it('× hides a suggestion, "Show 1 dismissed" lists it, a tap on it brings it back', async () => {
    await show(newCase(PLAN));
    await tap(byLabel(chip('extraction'), /^Dismiss Extraction/));
    expect(host!.querySelector('[data-plan-step="extraction"]')).toBeNull();
    expect(store().steps['0']).toEqual([{ text: 'Scaling', hl: false }]);
    const show1 = [...host!.querySelectorAll('button')].find((b) => /dismissed/.test(b.textContent ?? ''))!;
    expect(show1.textContent).toBe('Show 1 dismissed');
    await tap(show1);
    expect(chip('extraction')).not.toBeNull();
    expect(chip('extraction').textContent).toContain('Tap to bring back');
    expect(chip('extraction').querySelectorAll('button')).toHaveLength(1);
    await tap(mainBtn('extraction'));
    expect(chip('extraction').querySelectorAll('button')).toHaveLength(3);
    expect([...host!.querySelectorAll('button')].some((b) => /dismissed/.test(b.textContent ?? ''))).toBe(false);
  });

  it('a strip with everything dismissed still offers the way back', async () => {
    await show(newCase([['extraction', ['18']]]));
    await tap(byLabel(chip('extraction'), /^Dismiss/));
    expect(strip()).not.toBeNull();
    expect(strip()!.textContent).toContain('Show 1 dismissed');
  });
});

describe('PlanStepsStrip: Add all', () => {
  // all three have a sure stage in an orthodontic case: extraction and space maintainer by their words ("Extractions", "Space closure"), tooth movement by its specialty
  const THREE: Array<[string, string[]]> = [['extraction', ['18']], ['orthoMove', ['11']], ['spaceMaintainer', ['36']]];
  const allBtn = () => host!.querySelector<HTMLButtonElement>('[data-plan-steps-all]');

  it('is offered from three suggestions on, not for two', async () => {
    await show(newCase(PLAN));
    expect(allBtn()).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    root = null;
    await show(newCase(THREE));
    expect(allBtn()!.textContent).toBe('Add all (3)');
  });

  it('adds every open suggestion in ONE editor update with one toast and one Undo', async () => {
    await show(newCase(THREE));
    await tap(allBtn());
    expect(store().steps['0'].map((x) => x.text)).toEqual(['Scaling', 'Extraction: 18']);
    expect(store().steps['1']).toHaveLength(2);
    expect(stepsOf('p:1').map((x) => x.teeth)).toEqual([['11'], ['36']]);
    expect(useEditor.getState().past).toHaveLength(1);
    expect(toasts().filter((x) => x.includes('3 steps added'))).toHaveLength(1);
    expect(go).not.toHaveBeenCalled();
    expect(allBtn()).toBeNull();
    const undo = lastUndo();
    await tap(undo);
    expect(store().steps['1']).toBeUndefined();
    expect(allBtn()!.textContent).toBe('Add all (3)');
  });

  it('does not add the dismissed ones', async () => {
    await show(newCase([...THREE, ['veneer', ['11']]]));
    await tap(byLabel(chip('veneer'), /^Dismiss/));
    expect(allBtn()!.textContent).toBe('Add all (3)');
    await tap(allBtn());
    expect(store().steps['2']).toBeUndefined();
    expect(host!.querySelector('[data-plan-step="veneer"]')).toBeNull();
  });
});

describe('PlanStepsStrip: Arabic', () => {
  it('reads in Arabic with no raw keys, and mirrors', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await show(newCase([['extraction', ['18', '28']], ['restoration', ['36']], ['crown.zirconia', ['16']]], { output: { ...blankCase(sp).output, lang: 'ar' } }));
    const text = strip()!.textContent ?? '';
    expect(text).toContain('من خطتك');
    expect(text).toContain('ضغطة واحدة تضيف الخطوة مع أسنانها.');
    expect(text).toContain('تاج · زركون');
    expect(text).toContain('أضف الكل (1)'); // only the sure one counts
    expect(text).toContain('اختر المرحلة');
    expect(text).not.toMatch(/\{\{|journey\.|widgets\./);
    for (const b of strip()!.querySelectorAll('button')) expect(b.getAttribute('aria-label') ?? b.textContent ?? '').not.toMatch(/\{\{|journey\.planSteps|[A-Za-z]+\.[a-z]+\./);
    await tap(mainBtn('extraction'));
    expect(toasts().some((x) => x.includes('أُضيفت الخطوة إلى'))).toBe(true);
    expect(chip('extraction').textContent).toContain('أُضيفت ←');
    expect(go).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/\{\{/);
    await i18n.changeLanguage('en');
  });
});
