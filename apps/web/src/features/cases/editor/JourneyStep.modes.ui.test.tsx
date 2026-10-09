import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { ConfirmHost, ToastHost, dismissAllConfirms } from '@/ui/overlays';
import type { CaseRecord } from '@/domain/types';
import { usePagePrompt } from '@/features/patientPage/store';
import { blankCase } from '../repo';
import { deriveJourney } from '../journey';
import { JourneyStep, type JourneyMode } from './JourneyStep';
import { addOwnStage } from './journeyActions';

/**
 * The two faces of the connected flow's journey, Plan and Track: the add-a-step field that is always there, the "…" menu of every step in Track (edit, teeth, move, remove),
 * the stage menu and "Add a stage" in Track, and the specialist folded behind "Specialist: you · Change".
 */
vi.setConfig({ testTimeout: 20000 });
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
  userId = `journey-modes-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  applyDir('en');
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
  applyDir('en');
});

const sp = getSpecialty('ortho');
/** Initial: Extractions (done, with teeth and a photo link), Bond upper, Scaling. */
function newCase(over: Partial<CaseRecord> = {}): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }, { text: 'Scaling', hl: false }], '1': [{ text: 'Gap closing visit', hl: false }] };
  c.journey = {
    v: 1,
    marks: { 'p:0|extractions': { s: 'done', at: 1_700_000_000_000 }, 'p:0|scaling': { s: 'skipped' } },
    photos: { 'p:0|extractions': [{ id: 'ph1', r: 'd' }] },
    teeth: { 'p:0|extractions': ['14'], 'p:0|bond upper': ['11'] },
  };
  return Object.assign(c, over);
}
async function show(mode: JourneyMode | undefined, c: CaseRecord = newCase()) {
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <JourneyStep mode={mode} />
        <ConfirmHost />
        <ToastHost />
      </MemoryRouter>,
    ),
  );
  return c;
}
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const store = () => useEditor.getState().c!;
const stageEl = (id = 'p:0') => host!.querySelector<HTMLElement>(`[data-stage="${id}"]`)!;
const stageIds = () => [...host!.querySelectorAll('[data-stage]')].map((e) => e.getAttribute('data-stage'));
const rowsOf = (id = 'p:0') => [...stageEl(id).querySelectorAll<HTMLLIElement>('ul > li')].filter((li) => li.querySelector('[data-chip-main]'));
const stepsOf = (slot = '0') => store().steps[slot]!.map((x) => x.text);
const tap = (b: Element | null | undefined) => act(async () => void (b as HTMLElement).click());
const pointerDown = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
const key = (el: Element, k: string) => act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const addField = (id = 'p:0') => stageEl(id).querySelector<HTMLInputElement>('input[role="combobox"][aria-label]')!;
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const item = (label: string) => menuItems().find((i) => i.textContent === label);
const menuButton = (i: number, id = 'p:0') => rowsOf(id)[i]!.querySelector<HTMLButtonElement>('[data-chip-menu]')!;
async function openRowMenu(i: number, id = 'p:0') {
  await pointerDown(menuButton(i, id));
}
const chooseItem = async (label: string) => {
  await tap(item(label));
  await settle();
};
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');
const dialogButton = (re: RegExp) => [...(dialog()?.querySelectorAll('button') ?? [])].find((b) => re.test(b.textContent ?? ''));
const toastEl = (re: RegExp) => [...document.querySelectorAll<HTMLElement>('[role="status"]')].filter((e) => re.test(e.textContent ?? '')).at(-1);
const marks = () => store().journey?.marks ?? {};

describe.each<JourneyMode>(['plan', 'track'])('the add-a-step field in %s', (mode) => {
  it('is there without any tap (no "Add a step" button), says how it works, and keeps the specialist folded away', async () => {
    await show(mode);
    const input = addField();
    expect(input).toBeTruthy();
    expect(input.placeholder).toBe('Add a step and press Enter');
    expect(host!.querySelector('[data-chip-add-toggle]')).toBeNull();
    // the specialist field is not in the stage until "Change" is tapped
    expect(stageEl().querySelectorAll('input[role="combobox"]')).toHaveLength(1);
    expect(stageEl().querySelector('[data-specialist-change]')).not.toBeNull();
  });

  it('Enter adds the step above the field and the field keeps focus, so several steps can be typed in a row', async () => {
    await show(mode);
    const input = addField();
    await act(async () => input.focus());
    type(input, 'First extra');
    await key(input, 'Enter');
    type(input, 'Second extra');
    await key(input, 'Enter');
    expect(stepsOf()).toEqual(['Extractions', 'Bond upper', 'Scaling', 'First extra', 'Second extra']);
    expect(addField()).toBe(input); // the same element, not replaced
    expect(document.activeElement).toBe(input);
    // the new rows are above the field
    const last = rowsOf().at(-1)!;
    expect(last.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // and the existing ticks are untouched
    expect(Object.keys(marks()).sort()).toEqual(['p:0|extractions', 'p:0|scaling']);
  });

  it('offers the usual suggestions under the field (no button to open them) and a tap adds one without moving it', async () => {
    await show(mode);
    const suggestions = [...stageEl().querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].filter((b) => !b.hasAttribute('data-chip-status') && !b.hasAttribute('data-chip-main'));
    expect(suggestions.length).toBeGreaterThan(0);
    const pick = suggestions.find((b) => b.getAttribute('aria-pressed') === 'false')!;
    const name = pick.textContent!.trim();
    await tap(pick);
    expect(stepsOf()).toContain(name);
    expect(pick.isConnected).toBe(true);
    expect(pick.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Plan keeps what the owner likes', () => {
  it('still has the pencil, the cross and drag-to-reorder on every step, and no row menu', async () => {
    await show('plan');
    expect(stageEl().querySelectorAll('ul > li').length).toBeGreaterThan(0);
    expect(stageEl().querySelector('button[aria-label^="Remove"]')).not.toBeNull();
    expect(stageEl().querySelector('button[aria-label^="Edit"]')).not.toBeNull();
    expect(stageEl().querySelector('[aria-keyshortcuts]')).not.toBeNull();
    expect(stageEl().querySelector('[data-chip-menu]')).toBeNull();
  });
});

describe('Track: the menu of every step', () => {
  beforeEach(() => show('track'));

  it('each row has the tick first (its own big button) and one "…" button at the very end, named for the step', async () => {
    const rows = rowsOf();
    expect(rows).toHaveLength(3);
    for (const li of rows) {
      const buttons = [...li.querySelectorAll<HTMLButtonElement>('button, input[type="date"]')];
      const tick = li.querySelector('[data-chip-status]')!;
      const menu = li.querySelector<HTMLButtonElement>('[data-chip-menu]')!;
      expect(tick).not.toBe(menu);
      expect(buttons[0]).toBe(tick);
      expect(buttons.at(-1)).toBe(menu);
      expect(menu.className).toContain('size-11'); // 44 px
    }
    const menu = menuButton(1);
    expect(menu.getAttribute('aria-label')).toBe('More for Bond upper');
    expect(menu.getAttribute('aria-haspopup')).toBe('menu');
    // no second set of icons in the row
    expect(stageEl().querySelector('button[aria-label^="Remove"]')).toBeNull();
    expect(stageEl().querySelector('button[aria-label^="Edit"]')).toBeNull();
  });

  it('lists Edit name, Teeth, Move up, Move down and Remove (Remove last, as a danger item); the ends cannot move past themselves', async () => {
    await openRowMenu(0);
    expect(menuItems().map((i) => i.textContent)).toEqual(['Edit name', 'Teeth', 'Move up', 'Move down', 'Remove']);
    expect(item('Move up')!.getAttribute('aria-disabled')).toBe('true');
    expect(item('Move down')!.getAttribute('aria-disabled')).toBeNull();
    expect(item('Remove')!.className).toContain('text-danger');
    await key(document.activeElement ?? document.body, 'Escape');
    await settle();
    await openRowMenu(2);
    expect(item('Move down')!.getAttribute('aria-disabled')).toBe('true');
    expect(item('Move up')!.getAttribute('aria-disabled')).toBeNull();
  });

  it('Edit name renames in the row and the step keeps its tick, date, teeth and photos', async () => {
    await openRowMenu(0);
    await chooseItem('Edit name');
    const edit = stageEl().querySelector<HTMLInputElement>('input[aria-label="Edit"]')!;
    expect(edit.value).toBe('Extractions');
    expect(document.activeElement).toBe(edit);
    type(edit, 'Extractions of 14');
    await key(edit, 'Enter');
    expect(stepsOf()).toEqual(['Extractions of 14', 'Bond upper', 'Scaling']);
    expect(marks()['p:0|extractions of 14']).toEqual({ s: 'done', at: 1_700_000_000_000 });
    expect(marks()['p:0|extractions']).toBeUndefined();
    expect(store().journey?.teeth?.['p:0|extractions of 14']).toEqual(['14']);
    expect(store().journey?.photos?.['p:0|extractions of 14']).toEqual([{ id: 'ph1', r: 'd' }]);
    expect(marks()['p:0|scaling']).toEqual({ s: 'skipped' });
    // the row shows it as done, with its date
    expect(rowsOf()[0]!.querySelector('[data-chip-status]')!.getAttribute('data-chip-status')).toBe('done');
  });

  it('Move down and Move up reorder inside the stage and the marks, teeth and photos stay with their steps', async () => {
    await openRowMenu(0);
    await chooseItem('Move down');
    expect(stepsOf()).toEqual(['Bond upper', 'Extractions', 'Scaling']);
    const statuses = () => rowsOf().map((li) => li.querySelector('[data-chip-status]')!.getAttribute('data-chip-status'));
    expect(statuses()).toEqual(['planned', 'done', 'skipped']);
    expect(marks()['p:0|extractions']).toEqual({ s: 'done', at: 1_700_000_000_000 });
    // focus comes back to the "…" of the step that moved, so the keyboard can go on
    expect(document.activeElement).toBe(menuButton(1));
    await openRowMenu(2);
    await chooseItem('Move up');
    expect(stepsOf()).toEqual(['Bond upper', 'Scaling', 'Extractions']);
    expect(statuses()).toEqual(['planned', 'skipped', 'done']);
    const view = deriveJourney(store(), sp).stages[0]!.steps;
    expect(view.map((s) => [s.text, s.status, s.teeth, s.photos.length])).toEqual([
      ['Bond upper', 'planned', ['11'], 0],
      ['Scaling', 'skipped', [], 0],
      ['Extractions', 'done', ['14'], 1], // the photo link goes with the step
    ]);
    expect(store().journey?.photos?.['p:0|extractions']).toEqual([{ id: 'ph1', r: 'd' }]);
  });

  it('Remove takes the step out with an Undo that brings it back with its tick, date, teeth and photo link', async () => {
    const before = store();
    await openRowMenu(0);
    await chooseItem('Remove');
    expect(stepsOf()).toEqual(['Bond upper', 'Scaling']);
    expect(marks()['p:0|extractions']).toBeUndefined();
    const toast = toastEl(/Step removed: Extractions/)!;
    expect(toast).toBeTruthy();
    const undo = [...toast.querySelectorAll('button')].find((b) => b.textContent === 'Undo')!;
    await tap(undo);
    await settle();
    expect(stepsOf()).toEqual(['Extractions', 'Bond upper', 'Scaling']);
    expect(store().journey).toEqual(before.journey);
    expect(rowsOf()[0]!.querySelector('[data-chip-status]')!.getAttribute('data-chip-status')).toBe('done');
  });

  it('no confirm dialog stands in the way of Remove (Undo is the safety net), and a slip on the tick can never remove anything', async () => {
    await openRowMenu(1);
    await chooseItem('Remove');
    expect(dialog()).toBeNull();
    expect(stepsOf()).toEqual(['Extractions', 'Scaling']);
  });

  it('Teeth opens the teeth picker of that step', async () => {
    await openRowMenu(1);
    await chooseItem('Teeth');
    await settle();
    expect(dialog()).not.toBeNull();
    expect(dialog()!.textContent).toContain('Bond upper');
  });

  it('the tick is still one tap, and the very same element stays at the same place afterwards', async () => {
    const before = rowsOf();
    const tick = before[1]!.querySelector<HTMLButtonElement>('[data-chip-status]')!;
    await tap(tick);
    expect(marks()['p:0|bond upper']?.s).toBe('done');
    const after = rowsOf();
    expect(after[1]).toBe(before[1]);
    expect(after[1]!.querySelector('[data-chip-status]')).toBe(tick);
    expect(after.map((li) => li.querySelector('[data-chip-menu]'))).toEqual(before.map((li) => li.querySelector('[data-chip-menu]')));
    // one more tap: skipped, still the same element
    await tap(tick);
    expect(marks()['p:0|bond upper']?.s).toBe('skipped');
    expect(rowsOf()[1]!.querySelector('[data-chip-status]')).toBe(tick);
  });

  it('the menu works from the keyboard: Enter opens it, arrows move, Escape closes it and gives focus back to its button', async () => {
    const btn = menuButton(1);
    await act(async () => btn.focus());
    await key(btn, 'Enter');
    await settle();
    expect(menuItems().length).toBe(5);
    await key(document.activeElement ?? document.body, 'ArrowDown');
    await settle();
    expect(menuItems()).toContain(document.activeElement as HTMLElement);
    await key(document.activeElement ?? document.body, 'Escape');
    await settle(120);
    expect(menuItems()).toHaveLength(0);
    expect(document.activeElement).toBe(btn);
    // Space opens it too
    await key(btn, ' ');
    await settle();
    expect(menuItems().length).toBe(5);
  });
});

describe('Track: the controls of a stage', () => {
  beforeEach(async () => {
    await show('track');
    act(() => void addOwnStage('Retention', null));
    await settle();
  });
  const stageMenu = async (id: string) => pointerDown(stageEl(id).querySelector('button[aria-label="Stage options"]')!);
  const ownId = () => stageIds().find((id) => id!.startsWith('x:'))!;

  it('has its menu back: Rename, Specialist…, Remove for a phase; an added stage also Move up and Move down', async () => {
    await stageMenu('p:0');
    expect(menuItems().map((i) => i.textContent)).toEqual(['Rename', 'Specialist…', 'Remove stage']);
    await key(document.activeElement ?? document.body, 'Escape');
    await settle();
    await stageMenu(ownId());
    expect(menuItems().map((i) => i.textContent)).toEqual(['Rename', 'Specialist…', 'Move up', 'Move down', 'Remove stage']);
    expect(item('Move down')!.getAttribute('aria-disabled')).toBe('true');
  });

  it('Rename gives the stage a name of its own', async () => {
    await stageMenu('p:0');
    await chooseItem('Rename');
    const input = dialog()!.querySelector<HTMLInputElement>('input')!;
    type(input, 'Preparation');
    await tap(dialogButton(/^Save$/));
    await settle();
    expect(stageEl('p:0').querySelector('h3')!.textContent).toBe('Preparation');
  });

  it('Move up puts an added stage before the one above it', async () => {
    const own = ownId();
    await stageMenu(own);
    await chooseItem('Move up');
    const ids = stageIds();
    expect(ids.indexOf(own)).toBe(ids.length - 2);
  });

  it('Remove asks first, then removes with Undo; "Add a stage" brings a removed stage back', async () => {
    const title = stageEl('p:1').querySelector('h3')!.textContent;
    await stageMenu('p:1');
    await chooseItem('Remove stage');
    await tap(dialogButton(/^Remove stage$/));
    await settle();
    expect(stageEl('p:1')).toBeNull();
    const undo = [...(toastEl(/Stage removed/)?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Undo');
    expect(undo).toBeTruthy();

    const addStage = [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Add stage')!;
    expect(addStage).toBeTruthy();
    await tap(addStage);
    await settle();
    expect(dialog()!.textContent).toContain('Bring back a removed stage');
    expect(dialog()!.textContent).toContain('Write my own…');
    await tap([...dialog()!.querySelectorAll('button')].find((b) => b.textContent === title));
    await settle();
    expect(stageEl('p:1')).not.toBeNull();
  });

  it('"Add a stage" sits after the stages, and the next-visit and page buttons stay', async () => {
    const add = [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Add stage')!;
    const lastStage = host!.querySelectorAll('[data-stage]').item(host!.querySelectorAll('[data-stage]').length - 1);
    expect(lastStage.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host!.querySelector('input[type="date"][id]')).not.toBeNull();
    expect(stageEl('p:0').querySelector('[data-step-photos]')).not.toBeNull();
  });
});

describe.each<JourneyMode>(['plan', 'track'])('the specialist in %s', (mode) => {
  it('is folded away: one quiet line "Specialist: you" with a Change button; Change opens the field below the line and the button does not move', async () => {
    await show(mode);
    const block = stageEl().querySelector('[data-specialist-block]')!;
    expect(block.textContent).toContain('Specialist: you');
    expect(stageEl().textContent).not.toContain('Who does this stage');
    const change = block.querySelector<HTMLButtonElement>('[data-specialist-change]')!;
    expect(change.getAttribute('aria-expanded')).toBe('false');
    expect(change.className).toContain('min-h-11');
    await tap(change);
    expect(change.isConnected).toBe(true);
    expect(block.querySelector('[data-specialist-change]')).toBe(change);
    expect(change.getAttribute('aria-expanded')).toBe('true');
    // the field is below the line, so nothing above the tapped button moved
    const field = block.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    expect(field).toBeTruthy();
    expect(change.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(block.textContent).toContain('Who does this stage');
    await tap(change);
    expect(block.querySelector('input[role="combobox"]')).toBeNull();
  });

  it('typing a specialist shows the chip "with Dr …" beside the stage title and the line names them', async () => {
    await show(mode);
    await tap(stageEl().querySelector('[data-specialist-change]'));
    const field = stageEl().querySelector<HTMLInputElement>('[data-specialist-block] input[role="combobox"]')!;
    type(field, 'Dr Sara Adel');
    expect(store().journey?.stages?.['p:0']?.owner).toBe('Dr Sara Adel');
    const chip = stageEl().querySelector('[data-stage-specialist]')!;
    expect(chip.textContent).toBe('with Dr Sara Adel');
    expect(chip.previousElementSibling!.tagName).toBe('H3'); // beside the title
    expect(stageEl().querySelector('[data-specialist-block]')!.textContent).toContain('Specialist: Dr Sara Adel');
  });

  it('a stage that already has a specialist shows the chip and the line without opening anything', async () => {
    const c = newCase();
    c.journey = { ...c.journey!, stages: { 'p:0': { owner: 'Dr Mona', note: '' } } };
    await show(mode, c);
    expect(stageEl().querySelector('[data-stage-specialist]')!.textContent).toBe('with Dr Mona');
    expect(stageEl().querySelectorAll('input[role="combobox"]')).toHaveLength(1);
    expect(stageEl('p:1').querySelector('[data-stage-specialist]')).toBeNull();
  });

  it('the stage menu has "Specialist…", which opens the same field and puts the cursor in it', async () => {
    await show(mode);
    await pointerDown(stageEl().querySelector('button[aria-label="Stage options"]')!);
    await tap(item('Specialist…'));
    await settle();
    const field = stageEl().querySelector<HTMLInputElement>('[data-specialist-block] input[role="combobox"]')!;
    expect(field).toBeTruthy();
    expect(document.activeElement).toBe(field);
    expect(stageEl().querySelector('[data-specialist-change]')!.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('Specialist: nothing tapped moves', () => {
  it('in Track, opening the specialist leaves the tick rows (and their order) exactly as they were', async () => {
    await show('track');
    const rows = rowsOf();
    const ticks = rows.map((li) => li.querySelector('[data-chip-status]'));
    await tap(stageEl().querySelector('[data-specialist-change]'));
    expect(rowsOf()).toEqual(rows);
    expect(rowsOf().map((li) => li.querySelector('[data-chip-status]'))).toEqual(ticks);
    await tap(ticks[1]);
    expect(rowsOf()[1]!.querySelector('[data-chip-status]')).toBe(ticks[1]);
  });
});

describe('the classic journey (no mode) is as it was', () => {
  it('still shows the Specialist field in every stage and the whole stage menu without "Specialist…"', async () => {
    await show(undefined);
    expect(stageEl().textContent).toContain('Who does this stage');
    expect(stageEl().querySelector('[data-specialist-block]')).toBeNull();
    expect(stageEl().querySelector('[data-stage-specialist]')).toBeNull();
    expect(stageEl().querySelector('[data-chip-menu]')).toBeNull();
    await pointerDown(stageEl().querySelector('button[aria-label="Stage options"]')!);
    expect(menuItems().map((i) => i.textContent)).toEqual(['Rename', 'Remove stage']);
  });
});

describe('in Arabic (right to left)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
  });

  it('Track speaks Arabic: the add field, the step menu and the specialist line', async () => {
    await show('track');
    expect(addField().placeholder).toBe('أضف خطوة واضغط Enter');
    expect(menuButton(0).getAttribute('aria-label')).toBe('المزيد لـ Extractions');
    expect(stageEl().querySelector('[data-specialist-block]')!.textContent).toContain('الأخصائي: أنت');
    await openRowMenu(1);
    expect(menuItems().map((i) => i.textContent)).toEqual(['تعديل الاسم', 'الأسنان', 'تحريك لأعلى', 'تحريك لأسفل', 'حذف']);
    // the "…" is still the last thing in the row (it sits at the left in right-to-left, by logical order)
    const li = rowsOf()[1]!;
    const buttons = [...li.querySelectorAll('button')];
    expect(buttons.at(-1)).toBe(menuButton(1));
    expect(li.querySelector('[data-chip-menu]')!.className).toContain('me-0.5');
  });

  it('a specialist in Arabic reads "مع د. …" beside the title', async () => {
    const c = newCase();
    c.journey = { ...c.journey!, stages: { 'p:0': { owner: 'د. منى', note: '' } } };
    await show('plan', c);
    expect(stageEl().querySelector('[data-stage-specialist]')!.textContent).toBe('مع د. منى');
    expect(stageEl().querySelector('[data-specialist-block]')!.textContent).toContain('الأخصائي: د. منى');
  });
});
