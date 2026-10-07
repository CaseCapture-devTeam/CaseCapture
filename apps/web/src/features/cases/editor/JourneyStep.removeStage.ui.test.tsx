import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { ConfirmHost, ToastHost, dismissAllConfirms } from '@/ui/overlays';
import type { CaseRecord } from '@/domain/types';
import { usePagePrompt } from '@/features/patientPage/store';
import { blankCase } from '../repo';
import { deriveJourney } from '../journey';
import { ColumnsStep } from './ColumnsStep';
import { JourneyStep } from './JourneyStep';
import { bringBackStage, dropStage, setStageChips } from './journeyActions';

const events = vi.hoisted(() => ({
  trackStatusChanged: vi.fn(),
  trackJourneyMark: vi.fn(),
  trackJourneyOwner: vi.fn(),
  trackJourneyStageAdd: vi.fn(),
  trackJourneyStageRename: vi.fn(),
  trackJourneyCompleted: vi.fn(),
  trackJourneySpecialistPick: vi.fn(),
  trackJourneySpecialistInvite: vi.fn(),
}));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), ...events }));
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
  userId = `remove-stage-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  Element.prototype.scrollIntoView = vi.fn();
  usePagePrompt.getState().disarm();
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
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

const sp = getSpecialty('ortho');
/** Three phases with steps; the middle one has a tick, a date, a typed owner, a note and a name of the dentist's own. */
function newCase(over: Partial<CaseRecord> = {}): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Gap closing visit', hl: false }, { text: 'Detailing', hl: true }], '2': [{ text: 'Debond', hl: false }] };
  c.journey = {
    v: 1,
    marks: { 'p:1|gap closing visit': { s: 'done', at: 5 }, 'p:0|extractions': { s: 'done', at: 6 } },
    stages: { 'p:1': { owner: 'Dr Sara', note: 'wait two weeks', title: 'Closing' } },
    photos: { 'p:1|gap closing visit': [{ id: 'ph1', r: 'd' }] },
    teeth: { 'p:1|gap closing visit': ['11'] },
  };
  return Object.assign(c, over);
}
async function show(c: CaseRecord = newCase(), node: 'journey' | 'columns' = 'journey') {
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <>
        {node === 'journey' ? <JourneyStep /> : <ColumnsStep kind="steps" />}
        <ConfirmHost />
        <ToastHost />
      </>,
    ),
  );
  return c;
}
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const store = () => useEditor.getState().c!;
const stageEl = (id: string) => host!.querySelector<HTMLElement>(`[data-stage="${id}"]`);
const stageIds = () => [...host!.querySelectorAll('[data-stage]')].map((e) => e.getAttribute('data-stage'));
const tap = (b: Element | null | undefined) => act(async () => void (b as HTMLElement).click());
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');
const dialogButton = (re: RegExp) => [...(dialog()?.querySelectorAll('button') ?? [])].find((b) => re.test(b.textContent ?? ''));
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const ar = () => i18n.language === 'ar';
async function openMenu(id: string) {
  const trigger = stageEl(id)!.querySelector<HTMLElement>(`button[aria-label="${ar() ? 'خيارات المرحلة' : 'Stage options'}"]`)!;
  await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
}
const removeItem = () => menuItems().find((i) => i.textContent === (ar() ? 'حذف المرحلة' : 'Remove stage'));
const addStageButton = () => [...host!.querySelectorAll('button')].find((b) => b.textContent === (ar() ? 'إضافة مرحلة' : 'Add stage'));
// The toast list is global and a toast lives for seconds, so an earlier test's toast may still be there: the newest one is ours.
const toastEl = () => [...document.querySelectorAll<HTMLElement>('[role="status"]')].filter((e) => /Stage removed|تمت إزالة المرحلة/.test(e.textContent ?? '')).at(-1);
const undoButton = () => [...(toastEl()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === (ar() ? 'تراجع' : 'Undo'));
/** Menu, Remove, and confirm. */
async function removeStageViaUi(id: string) {
  await openMenu(id);
  await tap(removeItem());
  await settle();
  await tap(dialogButton(ar() ? /^حذف المرحلة$/ : /^Remove stage$/));
  await settle();
}
async function openAddDialog() {
  await tap(addStageButton());
  await settle();
}

describe('removing a stage of the specialty from this case', () => {
  it('every stage has Remove in its menu (a phase: Rename and Remove; an added stage also Move up and Move down)', async () => {
    await show();
    for (const id of ['p:0', 'p:1', 'p:2']) {
      await openMenu(id);
      expect(menuItems().map((i) => i.textContent)).toEqual(['Rename', 'Remove stage']);
      await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
      await settle();
    }
  });

  it('asks first (and says what happens), Cancel leaves everything, Remove takes the card, its steps and its status out of this case', async () => {
    const c = await show();
    await openMenu('p:1');
    await tap(removeItem());
    await settle();
    const text = dialog()!.textContent!;
    expect(text).toContain('Remove this stage?');
    expect(text).toContain('"Closing" and its steps are removed from this case.');
    expect(text).toContain('bring the stage back later from Add stage');
    expect(text).not.toContain('Colleagues on this case'); // not shared
    await tap(dialogButton(/Cancel/));
    await settle();
    expect(stageEl('p:1')).not.toBeNull();
    expect(store()).toEqual(c);

    await removeStageViaUi('p:1');
    expect(stageIds()).toEqual(['p:0', 'p:2']);
    expect(store().steps['1']).toEqual([]);
    expect(store().journey).toEqual({ v: 1, marks: { 'p:0|extractions': { s: 'done', at: 6 } }, hidden: ['p:1'] });
    // the template is untouched
    expect(getSpecialty('ortho').steps).toHaveLength(3);
    expect(host!.textContent).not.toContain('Gap closing visit');
    expect(host!.textContent).not.toContain('Closing');
  });

  it('shows "Stage removed" with Undo, and Undo brings the card back with its steps, ticks, date, owner, note, name, photo link and teeth exactly', async () => {
    const c = await show();
    await removeStageViaUi('p:1');
    expect(toastEl()!.textContent).toContain('Stage removed');
    await tap(undoButton());
    await settle();
    expect(stageIds()).toEqual(['p:0', 'p:1', 'p:2']);
    expect(store().steps).toEqual(c.steps);
    expect(store().journey).toEqual(c.journey);
    expect(stageEl('p:1')!.querySelector('h3')?.textContent).toBe('Closing');
    expect(stageEl('p:1')!.querySelector('[data-chip-status="done"]')).not.toBeNull();
  });

  it('Undo does nothing once the dentist has changed something else after the removal (it would undo the wrong thing)', async () => {
    await show();
    await removeStageViaUi('p:1');
    const undo = undoButton()!;
    const input = stageEl('p:0')!.querySelector<HTMLInputElement>('input[role="combobox"][aria-label="Initial"]')!;
    type(input, 'Fit bands');
    await act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(store().steps['0']!.map((t) => t.text)).toContain('Fit bands');
    await tap(undo);
    await settle();
    expect(stageIds()).toEqual(['p:0', 'p:2']);
    expect(store().steps['0']!.map((t) => t.text)).toContain('Fit bands');
  });

  it('on a case shared with a team the question has one more sentence; on a case that is not shared it has not', async () => {
    const shared = newCase({ team: { id: 'TTTTTTTTTTTTTTTT', key: 'A'.repeat(43), showPatient: false, allowExport: true, sharedAt: 1, publishedAt: 1, hash: '', appliedSeq: 0 } });
    await show(shared);
    await openMenu('p:0');
    await tap(removeItem());
    await settle();
    expect(dialog()!.textContent).toContain('Colleagues on this case will stop seeing this stage.');
  });

  it('an added stage keeps its own words (no promise to bring it back) and is deleted outright; Undo still brings it back', async () => {
    const c = newCase();
    c.journey = { ...c.journey!, added: [{ id: 'x:abc', specialty: 'implant', title: 'Implant', steps: [{ text: 'Place implant', hl: false }] }] };
    await show(c);
    await openMenu('x:abc');
    await tap(removeItem());
    await settle();
    expect(dialog()!.textContent).toContain('You can undo this right away.');
    expect(dialog()!.textContent).not.toContain('bring the stage back');
    await tap(dialogButton(/^Remove stage$/));
    await settle();
    expect(stageEl('x:abc')).toBeNull();
    expect(store().journey!.hidden).toBeUndefined();
    await openAddDialog();
    expect(dialog()!.textContent).not.toContain('Bring back a removed stage');
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await settle();
    await tap(undoButton());
    await settle();
    expect(stageEl('x:abc')).not.toBeNull();
  });

  it('asks the patient page whether to send the change, when the case has a page', async () => {
    const c = newCase({ patientPage: { id: 'AAAAAAAAAAAAAAAA', key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8', lang: 'en', photoIds: [], showName: false, say: {}, createdAt: 1, updatedAt: 1, hash: 'h' } });
    await show(c);
    expect(usePagePrompt.getState().caseId).toBeNull();
    await removeStageViaUi('p:1');
    expect(usePagePrompt.getState().caseId).toBe(c.id);
  });

  it('on a case without a page nothing is armed', async () => {
    await show();
    await removeStageViaUi('p:1');
    expect(usePagePrompt.getState().caseId).toBeNull();
  });
});

describe('Bring back a removed stage', () => {
  it('is not in "Add a stage" while nothing was removed', async () => {
    await show();
    await openAddDialog();
    expect(dialog()!.textContent).not.toContain('Bring back a removed stage');
  });

  it('lists the removed stages first by their standard names, and one tap brings the stage back empty', async () => {
    await show();
    await removeStageViaUi('p:1');
    await removeStageViaUi('p:0');
    await openAddDialog();
    const group = dialog()!.querySelector('section')!;
    expect(group.querySelector('h3')!.textContent).toBe('Bring back a removed stage');
    expect(group.textContent).toContain('It comes back empty; add its steps again.');
    // template titles, in template order (not the dentist's own name for it)
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Initial', 'In progress']);
    // first in the dialog, before the specialty tiles
    expect(dialog()!.querySelector('section')!.compareDocumentPosition(dialogButton(/Write my own/)!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await tap([...group.querySelectorAll('button')].find((b) => b.textContent === 'In progress'));
    await settle();
    expect(dialog()).toBeNull();
    expect(stageIds()).toEqual(['p:1', 'p:2']);
    expect(store().journey!.hidden).toEqual(['p:0']);
    expect(store().steps['1']).toEqual([]);
    expect(stageEl('p:1')!.getAttribute('data-state')).toBe('empty');
    expect(stageEl('p:1')!.querySelector('h3')?.textContent).toBe('In progress');
    // typing a step into it works like any stage
    const input = stageEl('p:1')!.querySelector<HTMLInputElement>('input[role="combobox"][aria-label="In progress"]')!;
    type(input, 'Close spaces');
    await act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(store().steps['1']!.map((t) => t.text)).toEqual(['Close spaces']);
  });

  it('Add stage is still reachable when EVERY stage was removed, and every stage can be brought back', async () => {
    await show();
    for (const id of ['p:0', 'p:1', 'p:2']) await removeStageViaUi(id);
    expect(stageIds()).toEqual([]);
    expect(addStageButton()).toBeDefined();
    await openAddDialog();
    const group = dialog()!.querySelector('section')!;
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Initial', 'In progress', 'Finishing']);
    await tap(group.querySelector('button'));
    await settle();
    expect(stageIds()).toEqual(['p:0']);
  });

  it('removing a stage and bringing it back is one Undo step each', async () => {
    await show();
    const past = useEditor.getState().past.length;
    await removeStageViaUi('p:2');
    expect(useEditor.getState().past.length).toBe(past + 1);
    await openAddDialog();
    await tap(dialog()!.querySelector('section button'));
    await settle();
    expect(useEditor.getState().past.length).toBe(past + 2);
  });
});

describe('the actions', () => {
  it('dropStage on a phase clears its steps and is ONE undo step that restores steps, ticks, dates, photo links and teeth', async () => {
    const c = await show();
    const past = useEditor.getState().past.length;
    act(() => dropStage('p:1'));
    expect(useEditor.getState().past.length).toBe(past + 1);
    expect(store().steps['1']).toEqual([]);
    expect(store().journey!.hidden).toEqual(['p:1']);
    expect(deriveJourney(store(), sp).stages.map((s) => s.id)).toEqual(['p:0', 'p:2']);
    act(() => useEditor.getState().undo());
    expect(store().steps).toEqual(c.steps);
    expect(store().journey).toEqual(c.journey);
  });

  it('bringBackStage returns a removed phase empty, in one update', async () => {
    await show();
    act(() => dropStage('p:1'));
    const past = useEditor.getState().past.length;
    act(() => bringBackStage('p:1'));
    expect(useEditor.getState().past.length).toBe(past + 1);
    expect(store().journey!.hidden).toBeUndefined();
    expect(store().steps['1']).toEqual([]);
    expect(deriveJourney(store(), sp).stages.map((s) => s.id)).toEqual(['p:0', 'p:1', 'p:2']);
  });

  it('writing steps into a removed phase brings it back (nothing is typed into a stage that is not shown); writing nothing does not', async () => {
    await show();
    act(() => dropStage('p:1'));
    act(() => setStageChips('p:1', []));
    expect(store().journey!.hidden).toEqual(['p:1']);
    act(() => setStageChips('p:1', [{ text: 'New step', hl: false }]));
    expect(store().journey?.hidden).toBeUndefined();
    expect(deriveJourney(store(), sp).stages.map((s) => s.id)).toEqual(['p:0', 'p:1', 'p:2']);
    expect(store().steps['1']!.map((t) => t.text)).toEqual(['New step']);
  });

  it('typing into the column of a removed stage on the journey-off screen brings the stage back in the same update', async () => {
    const c = newCase();
    c.steps['1'] = [];
    c.journey = { v: 1, hidden: ['p:1'] };
    await show(c, 'columns');
    const past = useEditor.getState().past.length;
    const input = host!.querySelector<HTMLInputElement>('input[role="combobox"][aria-label="In progress"]')!;
    type(input, 'Close spaces');
    await act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(store().steps['1']!.map((t) => t.text)).toEqual(['Close spaces']);
    expect(store().journey).toBeUndefined();
    expect(useEditor.getState().past.length).toBe(past + 1);
    // and one Undo takes both back
    act(() => useEditor.getState().undo());
    expect(store().steps['1']).toEqual([]);
    expect(store().journey).toEqual({ v: 1, hidden: ['p:1'] });
  });
});

describe('in Arabic', () => {
  it('the question, the toast, Undo and "Bring back a removed stage" read in Arabic, with no raw keys and no {{', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await show(newCase({ team: { id: 'TTTTTTTTTTTTTTTT', key: 'A'.repeat(43), showPatient: false, allowExport: true, sharedAt: 1, publishedAt: 1, hash: '', appliedSeq: 0 } }));
    await openMenu('p:1');
    expect(menuItems().map((i) => i.textContent)).toContain('حذف المرحلة');
    await tap(removeItem());
    await settle();
    const text = dialog()!.textContent!;
    expect(text).toContain('ستتم إزالة «Closing» وخطواتها من هذه الحالة.');
    expect(text).toContain('لن يرى الزملاء في هذه الحالة هذه المرحلة بعد الآن.');
    expect(text).not.toMatch(/\{\{|journey\./);
    await tap(dialogButton(/^حذف المرحلة$/));
    await settle();
    expect(toastEl()!.textContent).toContain('تمت إزالة المرحلة');
    expect(undoButton()).toBeDefined();
    await openAddDialog();
    const group = dialog()!.querySelector('section')!;
    expect(group.querySelector('h3')!.textContent).toBe('إعادة مرحلة أزلتها');
    expect(group.textContent).toContain('تعود فارغة؛ أضف خطواتها من جديد.');
    expect(dialog()!.textContent).not.toMatch(/\{\{|journey\./);
    expect(document.body.textContent).not.toMatch(/\{\{|journey\./);
  });
});
