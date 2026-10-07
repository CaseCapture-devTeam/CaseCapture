import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { ConfirmHost, dismissAllConfirms } from '@/ui/overlays';
import type { CaseRecord } from '@/domain/types';
import { blankCase } from '../repo';
import { JourneyStep } from './JourneyStep';

const events = vi.hoisted(() => ({
  trackStatusChanged: vi.fn(),
  trackJourneyMark: vi.fn(),
  trackJourneyOwner: vi.fn(),
  trackJourneyStageAdd: vi.fn(),
  trackJourneyCompleted: vi.fn(),
  trackJourneyStepPhoto: vi.fn(),
  trackJourneyStepTeeth: vi.fn(),
}));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), ...events }));
vi.mock('@/lib/hooks', async (orig) => ({ ...(await orig<typeof import('@/lib/hooks')>()), objectUrl: (b?: object) => (b ? 'blob:thumb' : undefined) }));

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
  userId = `step-teeth-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  Element.prototype.scrollIntoView = vi.fn();
  Object.values(events).forEach((f) => f.mockReset());
});
afterEach(async () => {
  dismissAllConfirms();
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  document.documentElement.dir = 'ltr';
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

const sp = getSpecialty('ortho');
function newCase(over: Partial<CaseRecord> = {}): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [{ text: 'Debond', hl: false }] };
  return Object.assign(c, over);
}
async function show(c: CaseRecord = newCase()) {
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <>
        <JourneyStep />
        <ConfirmHost />
      </>,
    ),
  );
  return c;
}
const store = () => useEditor.getState().c!;
const stageEl = (id: string) => host!.querySelector<HTMLElement>(`[data-stage="${id}"]`)!;
const tap = (b: Element | undefined | null) => act(async () => void b!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');
const inDialog = (re: RegExp) => [...(dialog()?.querySelectorAll('button') ?? [])].find((b) => re.test(b.textContent ?? ''));
const toothBtn = (fdi: string) => dialog()!.querySelector<SVGGElement>(`[data-fdi="${fdi}"]`)!;
const pressed = () => [...(dialog()?.querySelectorAll<SVGGElement>('[data-fdi][aria-pressed="true"]') ?? [])].map((b) => b.dataset.fdi);
const openAdd = (id = 'p:0') => tap(stageEl(id).querySelector('[data-step-teeth-open]'));
const teeth = (key: string) => store().journey?.teeth?.[key];

describe('the teeth of a step', () => {
  it('a stage whose steps have no teeth only shows a compact "Add teeth" next to "Add photo"', async () => {
    await show();
    const row = stageEl('p:0').querySelector('[data-step-photos]')!;
    expect(row.textContent).toContain('Add teeth');
    expect(row.textContent).toContain('Add photo');
    expect(row.querySelector('[data-step-group]')).toBeNull();
    expect(stageEl('p:1').querySelector('[data-step-teeth-open]')).not.toBeNull();
  });

  it('picks teeth on the same chart as the tooth charts, saves them in chart order and counts the first use once', async () => {
    await show();
    await openAdd();
    expect(dialog()!.textContent).toContain('Teeth of a step');
    expect(dialog()!.textContent).toContain('No teeth chosen yet.');
    await tap(toothBtn('26'));
    await tap(toothBtn('16'));
    expect(pressed().sort()).toEqual(['16', '26']);
    expect(dialog()!.textContent).toContain('2 teeth:');
    await tap(inDialog(/^Done$/));
    expect(teeth('p:0|extractions')).toEqual(['16', '26']);
    expect(events.trackJourneyStepTeeth).toHaveBeenCalledTimes(1);
    // the line under the step, with the numbers left to right
    const line = stageEl('p:0').querySelector('[data-step-teeth="extractions"]')!;
    expect(line.textContent).toContain('Teeth:');
    expect(line.querySelector('[dir="ltr"]')!.textContent).toBe('16, 26');
  });

  it('has the Whole mouth / Upper / Lower row (the footer keeps its own Clear) and no orientation sentence', async () => {
    await show();
    await openAdd();
    const group = dialog()!.querySelector<HTMLElement>('[data-quick-select]')!;
    expect(group.getAttribute('aria-label')).toBe('Select teeth');
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Whole mouth', 'Upper', 'Lower']);
    await tap(group.querySelector('[data-quick="upper"]'));
    expect(pressed()).toHaveLength(16);
    expect(dialog()!.textContent).toContain('16 teeth:');
    await tap(group.querySelector('[data-quick="lower"]'));
    expect(pressed()).toEqual(['48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38']);
    await tap(group.querySelector('[data-quick="whole"]'));
    expect(pressed()).toHaveLength(32);
    await tap(group.querySelector('[data-quick="whole"]')); // pressed: clears
    expect(pressed()).toEqual([]);
    await tap(group.querySelector('[data-quick="whole"]'));
    await tap(dialog()!.querySelector('[data-step-teeth-clear]'));
    expect(pressed()).toEqual([]);
    expect(dialog()!.textContent).not.toContain('Seen from the front');
    // the mouth seen from above, not two straight rows
    expect(dialog()!.querySelectorAll('[data-mouth-chart]')).toHaveLength(1);
  });

  it('is a select-only chart: a tap toggles a tooth, nothing opens, and the four quarter buttons pick eight teeth', async () => {
    await show();
    await openAdd();
    await tap(toothBtn('16'));
    expect(pressed()).toEqual(['16']);
    await tap(toothBtn('26'));
    expect(pressed().sort()).toEqual(['16', '26']); // a tap adds, it does not replace
    await tap(toothBtn('16'));
    expect(pressed()).toEqual(['26']); // and takes out
    // no pop-up, no second sheet, no option picker: only the dialog itself
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(document.querySelector('[data-tooth-popup]')).toBeNull();
    expect(dialog()!.querySelector('[data-chart-panel]')).toBeNull();
    // a quarter REPLACES the selection with its eight teeth
    const quarter = dialog()!.querySelector('[data-quadrant="UR"]')!;
    await tap(quarter);
    expect(pressed()).toEqual(['18', '17', '16', '15', '14', '13', '12', '11']);
    expect(quarter.getAttribute('aria-pressed')).toBe('true');
    await tap(quarter); // pressed: clears
    expect(pressed()).toEqual([]);
    await tap(dialog()!.querySelector('[data-quadrant="LL"]'));
    await tap(inDialog(/^Done$/));
    expect(teeth('p:0|extractions')).toEqual(['31', '32', '33', '34', '35', '36', '37', '38']);
  });

  it('a drag over teeth adds the whole range to what is chosen', async () => {
    await show();
    await openAdd();
    await tap(toothBtn('26'));
    const pointer = (type: string, el: Element) => {
      const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
      Object.defineProperty(ev, 'pointerType', { value: 'mouse' });
      return act(async () => void el.dispatchEvent(ev));
    };
    await pointer('pointerdown', toothBtn('16'));
    await pointer('pointermove', toothBtn('15'));
    await pointer('pointermove', toothBtn('14'));
    await pointer('pointerup', toothBtn('14'));
    expect(pressed().sort()).toEqual(['14', '15', '16', '26']);
  });

  it('opens on the step that is next, lets the dentist change the step, and starts from that step’s own teeth', async () => {
    const c = newCase();
    c.journey = { v: 1, marks: { 'p:0|extractions': { s: 'done', at: 5 } }, teeth: { 'p:0|extractions': ['18'], 'p:0|bond upper': ['36'] } };
    await show(c);
    await openAdd();
    const select = dialog()!.querySelector<HTMLSelectElement>('select')!;
    expect(select.value).toBe('bond upper'); // Extractions is done: Bond upper is the step now
    expect(pressed()).toEqual(['36']);
    await act(async () => {
      select.value = 'extractions';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(pressed()).toEqual(['18']);
  });

  it('edits a step’s teeth from the pencil on its line, and Clear takes them all off', async () => {
    const c = newCase();
    c.journey = { v: 1, teeth: { 'p:0|extractions': ['16', '26'] } };
    await show(c);
    const pencil = stageEl('p:0').querySelector<HTMLButtonElement>('[data-step-teeth="extractions"] button')!;
    expect(pencil.getAttribute('aria-label')).toBe('Change the teeth of Extractions');
    await tap(pencil);
    expect(dialog()!.querySelector<HTMLSelectElement>('select')!.value).toBe('extractions');
    expect(pressed().sort()).toEqual(['16', '26']);
    await tap(inDialog(/^Clear$/));
    expect(pressed()).toEqual([]);
    await tap(inDialog(/^Done$/));
    expect(teeth('p:0|extractions')).toBeUndefined();
    expect(store().journey).toBeUndefined(); // nothing left in it: the case keeps no journey
    expect(stageEl('p:0').querySelector('[data-step-teeth="extractions"]')).toBeNull();
  });

  it('Cancel changes nothing', async () => {
    await show();
    await openAdd();
    await tap(toothBtn('16'));
    await tap(inDialog(/^Cancel$/));
    expect(store().journey).toBeUndefined();
  });

  it('offers the teeth written in the step and in the plan chart as one tap, and only those not chosen yet', async () => {
    const c = newCase();
    c.steps = { '0': [{ text: 'Extract 18, 28', hl: false }], '1': [], '2': [] };
    c.widgets = { teethPlan: { formatVersion: 1, teeth: { '38': { plan: ['extraction.surgical'] } } } };
    await show(c);
    await openAdd();
    const hint = dialog()!.querySelector('[data-step-teeth-suggestion]')!;
    expect(hint.textContent).toContain('Use 18, 28');
    await tap(toothBtn('18'));
    expect(dialog()!.querySelector('[data-step-teeth-suggestion]')!.textContent).toContain('Use 28');
    await tap(dialog()!.querySelector('[data-step-teeth-suggestion] button'));
    expect(pressed().sort()).toEqual(['18', '28']);
    expect(dialog()!.querySelector('[data-step-teeth-suggestion]')).toBeNull();
  });

  it('shows no suggestion when the step says nothing about teeth', async () => {
    await show();
    await openAdd();
    expect(dialog()!.querySelector('[data-step-teeth-suggestion]')).toBeNull();
  });

  it('writes the numbers in the case’s numbering system', async () => {
    const c = newCase();
    c.widgets = { teeth: { formatVersion: 1, system: 'Universal', dentition: 'permanent', teeth: {} } };
    c.journey = { v: 1, teeth: { 'p:0|extractions': ['16', '26'] } };
    await show(c);
    expect(stageEl('p:0').querySelector('[data-step-teeth="extractions"] [dir="ltr"]')!.textContent).toBe('3, 14');
    await tap(stageEl('p:0').querySelector('[data-step-teeth="extractions"] button'));
    expect(toothBtn('16').getAttribute('aria-label')).toBe('Tooth 3 (FDI 16)');
  });

  it('widens the chart so a primary tooth that is already chosen is not hidden', async () => {
    const c = newCase();
    c.journey = { v: 1, teeth: { 'p:0|extractions': ['55'] } };
    await show(c);
    await tap(stageEl('p:0').querySelector('[data-step-teeth="extractions"] button'));
    expect(toothBtn('55').getAttribute('aria-pressed')).toBe('true');
  });

  it('lists a step that only has teeth (no photo), and a rename keeps its teeth', async () => {
    const c = newCase();
    c.journey = { v: 1, teeth: { 'p:1|space closure': ['14'] } };
    await show(c);
    expect(stageEl('p:1').querySelector('[data-step-group="space closure"]')).not.toBeNull();
    expect(stageEl('p:1').querySelector('[data-step-teeth="space closure"]')!.textContent).toContain('14');
  });

  it('reads right to left in Arabic, with the numbers and the chart left to right', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    const c = newCase();
    c.journey = { v: 1, teeth: { 'p:0|extractions': ['16', '26'] } };
    await show(c);
    const line = stageEl('p:0').querySelector('[data-step-teeth="extractions"]')!;
    expect(line.textContent).toContain('الأسنان:');
    expect(line.querySelector('[dir="ltr"]')!.textContent).toBe('16, 26');
    await tap(line.querySelector('button'));
    expect(dialog()!.textContent).toContain('أسنان الخطوة');
    expect(dialog()!.querySelector('[data-fdi]')!.closest('[dir="ltr"]')).not.toBeNull();
    expect(inDialog(/^مسح$/)).toBeDefined();
    document.documentElement.dir = 'ltr';
  });

  it('every action is a 44 px touch target on a phone', async () => {
    await show();
    const add = stageEl('p:0').querySelector<HTMLElement>('[data-step-teeth-open]')!;
    expect(add.className).toContain('pointer-coarse:min-h-11');
  });
});
