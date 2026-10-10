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
import { flushFrame, installFrames, removeFrames } from '@/test/frames';
import { installStageLayout, type StageBox } from '@/test/stageLayout';
import { blankCase } from '../repo';
import { deriveJourney } from '../journey';
import { JourneyStep, type JourneyMode } from './JourneyStep';

/**
 * A step goes to another stage: from its "…" menu ("Move to stage…", a dialog that lists the stages) or by hold-and-drag into the other stage's card. A ticked or skipped step
 * moves too and keeps its tick and its date; one toast says where it went and offers Undo while that move is still the last change.
 *
 * The case: Initial holds Extractions (done, dated, with teeth), Bond upper (planned, teeth), Scaling (skipped); In progress holds Hold and Check; Finishing is empty.
 */
vi.setConfig({ testTimeout: 20000 });
vi.mock('@/features/specialist/api', () => ({ searchDentists: vi.fn(), sendStageNotice: vi.fn() }));
// The toast is the app's own store (its messages outlive a test), so what is said is read from the call.
const toasts = vi.hoisted(() => vi.fn());
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: toasts }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
let unstage: (() => void) | null = null;
const origLi = HTMLLIElement.prototype.getBoundingClientRect;
const origUl = HTMLUListElement.prototype.getBoundingClientRect;

/** The stage cards one under the other (the header of a card is 40 px, rows are 40 px tall and 50 px apart). */
const BOX: Record<string, StageBox> = {
  'p:0': { left: 0, right: 300, top: 0, bottom: 400 },
  'p:1': { left: 0, right: 300, top: 450, bottom: 800 },
  'p:2': { left: 0, right: 300, top: 850, bottom: 1000 },
};
const HEAD = 40;
const stageOfEl = (el: Element) => el.closest('[data-stage]')?.getAttribute('data-stage') ?? 'p:0';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  userId = `journey-move-stage-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  applyDir('en');
  Element.prototype.scrollIntoView = vi.fn();
  usePagePrompt.getState().disarm();
  toasts.mockClear();
  installFrames();
  unstage = installStageLayout(BOX);
  HTMLLIElement.prototype.getBoundingClientRect = function (this: HTMLLIElement) {
    const y = BOX[stageOfEl(this)]!.top + HEAD + [...this.parentElement!.children].indexOf(this) * 50;
    return { left: 0, right: 300, top: y, bottom: y + 40, width: 300, height: 40, x: 0, y, toJSON: () => ({}) } as DOMRect;
  };
  HTMLUListElement.prototype.getBoundingClientRect = function (this: HTMLUListElement) {
    const top = BOX[stageOfEl(this)]!.top + HEAD;
    const bottom = top + Math.max(1, this.children.length) * 50 - 10;
    return { left: 0, right: 300, top, bottom, width: 300, height: bottom - top, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  };
});
afterEach(async () => {
  HTMLLIElement.prototype.getBoundingClientRect = origLi;
  HTMLUListElement.prototype.getBoundingClientRect = origUl;
  unstage?.();
  unstage = null;
  removeFrames();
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
  await new Promise((r) => setTimeout(r, 70)); // a drop swallows clicks for 60 ms (on the window)
});

const sp = getSpecialty('ortho');
function newCase(): CaseRecord {
  const c = blankCase(sp);
  c.steps = {
    '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }, { text: 'Scaling', hl: false }],
    '1': [{ text: 'Hold', hl: false }, { text: 'Check', hl: false }],
    '2': [],
  };
  c.journey = {
    v: 1,
    marks: { 'p:0|extractions': { s: 'done', at: 1_700_000_000_000 }, 'p:0|scaling': { s: 'skipped' } },
    teeth: { 'p:0|extractions': ['14'], 'p:0|bond upper': ['11'] },
  };
  return c;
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
}
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const store = () => useEditor.getState().c!;
const stageEl = (id: string) => host!.querySelector<HTMLElement>(`[data-stage="${id}"]`)!;
const rowsOf = (id: string) => [...stageEl(id).querySelectorAll<HTMLLIElement>(':scope ul[aria-label] > li')].filter((li) => li.querySelector('[data-chip-main]'));
const nameOf = (li: Element) => li.querySelector('[data-chip-main] span.text-start')!.textContent;
const texts = (id: string) => rowsOf(id).map(nameOf);
const stored = (key: string) => (store().steps[key] ?? []).map((x) => x.text);
const rowNamed = (id: string, name: string) => rowsOf(id).find((li) => nameOf(li) === name)!;
const marks = () => store().journey?.marks ?? {};
const click = (el: Element) => act(() => void (el as HTMLElement).click());
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const itemNamed = (label: string) => menuItems().find((i) => i.textContent === label);
async function openMenu(btn: Element) {
  await act(async () => void btn.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true })));
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');
const stageButtons = () => [...document.querySelectorAll<HTMLButtonElement>('[data-move-stage-dialog] [data-move-to]')];
/** What the last toast said, and its Undo (the editor's own, offered only while the move is still the last change). */
const toastSaid = () => (toasts.mock.calls.length ? String(toasts.mock.calls.at(-1)![0]) : null);
const toastAction = () => (toasts.mock.calls.at(-1)?.[1] as { action?: { label: string; run: () => void } } | undefined)?.action;
const undoToast = () => act(() => toastAction()!.run());
const floater = () => document.body.querySelector('body > .fixed');
const ptr = (target: EventTarget, type: string, x: number, y: number, pointerType = 'mouse') =>
  act(() => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: pointerType } });
    target.dispatchEvent(e);
    if (type === 'pointermove') flushFrame();
  });
const mainOf = (id: string, name: string) => rowNamed(id, name).querySelector<HTMLElement>('[data-chip-main]')!;
/** A row's top, in the layout above: the card's top, its header and the rows before it. */
const rowTop = (id: string, i: number) => BOX[id]!.top + HEAD + i * 50;

describe('Track: "…" → Move to stage…', () => {
  beforeEach(() => show('track'));

  it('lists every stage in order with its number, title and step count; the stage the step is in is marked and cannot be chosen', async () => {
    await openMenu(rowNamed('p:0', 'Bond upper').querySelector('[data-chip-menu]')!);
    await click(itemNamed('Move to stage…')!);
    await settle();
    expect(dialog()).not.toBeNull();
    expect(dialog()!.textContent).toContain('Move this step to');
    expect(dialog()!.textContent).toContain('Bond upper');
    expect(stageButtons().map((b) => b.getAttribute('data-move-to'))).toEqual(['p:0', 'p:1', 'p:2']);
    expect(stageButtons().map((b) => b.textContent)).toEqual(['1InitialIt is here now', '2In progress2 steps', '3Finishing0 steps']);
    expect(stageButtons()[0]!.disabled).toBe(true);
    expect(stageButtons()[0]!.getAttribute('aria-current')).toBe('true');
    expect(stageButtons()[1]!.disabled).toBe(false);
  });

  it('choosing a stage sends the step to the END of it, closes the dialog, says so with Undo, and focus goes to the step in its new place', async () => {
    await openMenu(rowNamed('p:0', 'Bond upper').querySelector('[data-chip-menu]')!);
    await click(itemNamed('Move to stage…')!);
    await settle();
    await click(stageButtons()[1]!);
    expect(texts('p:0')).toEqual(['Extractions', 'Scaling']);
    expect(texts('p:1')).toEqual(['Hold', 'Check', 'Bond upper']);
    expect(deriveJourney(store(), sp).stages[1]!.steps.at(-1)).toMatchObject({ text: 'Bond upper', status: 'planned', teeth: ['11'] });
    expect(toastSaid()).toBe('Moved to In progress');
    expect(toastAction()!.label).toBe('Undo');
    await settle(500);
    expect(dialog()).toBeNull();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled(); // nothing scrolls on a move
    expect(document.activeElement).toBe(mainOf('p:1', 'Bond upper'));
  });

  it('a done step keeps its tick and its date, a skipped one its skip; the whole move is ONE editor update and Undo brings everything back', async () => {
    const depth = useEditor.getState().past.length;
    await openMenu(rowNamed('p:0', 'Extractions').querySelector('[data-chip-menu]')!);
    await click(itemNamed('Move to stage…')!);
    await settle();
    await click(stageButtons()[2]!);
    await settle(100);
    expect(texts('p:2')).toEqual(['Extractions']);
    expect(marks()).toEqual({ 'p:2|extractions': { s: 'done', at: 1_700_000_000_000 }, 'p:0|scaling': { s: 'skipped' } });
    expect(rowNamed('p:2', 'Extractions').querySelector('[data-chip-status]')!.getAttribute('data-chip-status')).toBe('done');
    expect(rowNamed('p:2', 'Extractions').textContent).toContain('2023'); // the date shows on the row in its new stage
    expect(deriveJourney(store(), sp).stages[2]!.steps[0]!.teeth).toEqual(['14']);
    expect(useEditor.getState().past.length).toBe(depth + 1);
    await undoToast();
    expect(useEditor.getState().past.length).toBe(depth);
    expect(texts('p:0')).toEqual(['Extractions', 'Bond upper', 'Scaling']);
    expect(texts('p:2')).toEqual([]);
    expect(marks()).toEqual(newCase().journey!.marks);

    await openMenu(rowNamed('p:0', 'Scaling').querySelector('[data-chip-menu]')!);
    await click(itemNamed('Move to stage…')!);
    await settle();
    await click(stageButtons()[1]!);
    await settle(100);
    expect(marks()['p:1|scaling']).toEqual({ s: 'skipped' });
    expect(marks()['p:0|scaling']).toBeUndefined();
  });

  it('Undo is offered only while the move is the last change: after another edit it changes nothing', async () => {
    await openMenu(rowNamed('p:0', 'Bond upper').querySelector('[data-chip-menu]')!);
    await click(itemNamed('Move to stage…')!);
    await settle();
    await click(stageButtons()[1]!);
    await settle(100);
    const undo = toastAction()!.run;
    await click(rowNamed('p:1', 'Hold').querySelector('[data-chip-status]')!); // another change: Hold is ticked
    expect(marks()['p:1|hold']?.s).toBe('done');
    await act(async () => undo());
    expect(texts('p:1')).toEqual(['Hold', 'Check', 'Bond upper']); // the later tick was not undone, and neither was the move
    expect(marks()['p:1|hold']?.s).toBe('done');
  });

  it('a step never joins one of the same words: it gets a counter, and keeps its tick under the new words', async () => {
    useEditor.setState({ c: { ...store(), steps: { ...store().steps, '1': [{ text: 'Extractions', hl: false }] } } });
    await settle();
    await openMenu(rowNamed('p:0', 'Extractions').querySelector('[data-chip-menu]')!);
    await click(itemNamed('Move to stage…')!);
    await settle();
    await click(stageButtons()[1]!);
    await settle(100);
    expect(stored('1')).toEqual(['Extractions', 'Extractions (2)']);
    expect(marks()['p:1|extractions (2)']).toEqual({ s: 'done', at: 1_700_000_000_000 });
  });

  it('Escape closes the dialog without moving anything', async () => {
    await openMenu(rowNamed('p:0', 'Bond upper').querySelector('[data-chip-menu]')!);
    await click(itemNamed('Move to stage…')!);
    await settle();
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await settle(400);
    expect(dialog()).toBeNull();
    expect(texts('p:0')).toEqual(['Extractions', 'Bond upper', 'Scaling']);
    expect(toasts).not.toHaveBeenCalled();
  });

  it('a case with a single stage has no such line', async () => {
    const one = newCase();
    one.journey = { ...one.journey!, order: ['p:0'], hidden: ['p:1', 'p:2'] } as CaseRecord['journey'];
    await act(async () => root?.unmount());
    host?.remove();
    await show('track', one);
    expect(deriveJourney(store(), sp).stages).toHaveLength(1);
    await openMenu(rowNamed('p:0', 'Bond upper').querySelector('[data-chip-menu]')!);
    expect(itemNamed('Move to stage…')).toBeUndefined();
  });
});

describe('Plan: every step has a "…" with Move to stage…', () => {
  beforeEach(() => show('plan'));

  it('a step typed by hand (nothing to split or join) still has the button, with a 44 px target, and the line moves it', async () => {
    const row = rowNamed('p:0', 'Bond upper');
    const btn = row.querySelector<HTMLButtonElement>('[data-group-menu]')!;
    expect(btn).not.toBeNull();
    expect(btn.getAttribute('aria-label')).toBe('More for Bond upper');
    expect(btn.className).toContain('size-11');
    await openMenu(btn);
    expect(menuItems().map((i) => i.textContent)).toEqual(['Move to stage…']);
    await click(itemNamed('Move to stage…')!);
    await settle();
    await click(stageButtons()[2]!);
    await settle(100);
    expect(texts('p:2').map((x) => x?.replace(/^\d+/, ''))).toEqual(['Bond upper']);
    expect(stored('0')).toEqual(['Extractions', 'Scaling']);
    expect(marks()['p:0|scaling']).toEqual({ s: 'skipped' });
  });

  it('every row of the list has one, ticked steps included', () => {
    for (const li of rowsOf('p:0')) expect(li.querySelector('[data-group-menu]')).not.toBeNull();
  });
});

describe('Arabic', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await show('track');
  });

  it('the menu line, the dialog and the toast are in Arabic', async () => {
    await openMenu(rowNamed('p:0', 'Bond upper').querySelector('[data-chip-menu]')!);
    expect(itemNamed('نقل إلى مرحلة…')).toBeDefined();
    await click(itemNamed('نقل إلى مرحلة…')!);
    await settle();
    expect(dialog()!.textContent).toContain('انقل هذه الخطوة إلى');
    expect(dialog()!.textContent).toContain('هي هنا الآن');
    expect(stageButtons()[1]!.textContent).toContain('خطوتان');
    await click(stageButtons()[1]!);
    await settle(100);
    expect(toastSaid()).toBe(`نُقلت إلى ${deriveJourney(store(), sp).stages[1]!.title}`);
    expect(host!.textContent).toContain(i18n.t('cycle.reorderHint'));
  });
});

describe('Drag a step into another stage', () => {
  /** Hold the mouse on a step, and move out of its row a little (so the drag begins) and then to (x, y). */
  function lift(id: string, name: string, y: number, x = 20) {
    const from = rowTop(id, rowsOf(id).indexOf(rowNamed(id, name))) + 20;
    ptr(mainOf(id, name), 'pointerdown', 20, from);
    ptr(window, 'pointermove', 20, from + 8);
    ptr(window, 'pointermove', x, y);
  }

  describe('in Track', () => {
    beforeEach(() => show('track'));

    it('the stage under the pointer is the target (ring and dashed slot), the rows there make room, and the step\'s own row closes up', () => {
      lift('p:0', 'Bond upper', rowTop('p:1', 0) + 5); // upper half of the first row of In progress
      expect(floater()).not.toBeNull();
      expect(stageEl('p:1').hasAttribute('data-drop-target')).toBe(true);
      expect(stageEl('p:1').className).toContain('outline-accent');
      expect(stageEl('p:0').hasAttribute('data-drop-target')).toBe(false);
      const list = stageEl('p:1').querySelector('ul[aria-label]')!;
      expect([...list.children].map((li) => (li.hasAttribute('data-drop-slot') ? '[slot]' : li.textContent!.slice(0, 4)))).toEqual(['[slot]', expect.stringContaining('Hold'), expect.stringContaining('Chec')]);
      expect(rowNamed('p:0', 'Bond upper').className).toContain('size-0'); // gone from its own list, but its element is still there
      expect(stageEl('p:1').querySelector('[data-drop-slot]')!.getAttribute('aria-hidden')).toBe('true');
      ptr(window, 'pointerup', 20, rowTop('p:1', 0) + 5);
      expect(stageEl('p:1').hasAttribute('data-drop-target')).toBe(false);
      expect(stageEl('p:1').querySelector('[data-drop-slot]')).toBeNull();
    });

    it('a drop between the rows lands where the slot shows, with one toast and one editor update; Undo brings it back', async () => {
      const depth = useEditor.getState().past.length;
      lift('p:0', 'Bond upper', rowTop('p:1', 1) + 30); // lower half of the second row: the end... then back up to the gap before it
      lift('p:0', 'Bond upper', rowTop('p:1', 1) - 2);
      const slotY = stageEl('p:1').querySelector('[data-drop-slot]')!.getBoundingClientRect();
      ptr(window, 'pointerup', 20, slotY.top + 10);
      expect(stored('1')).toEqual(['Hold', 'Bond upper', 'Check']);
      expect(stored('0')).toEqual(['Extractions', 'Scaling']);
      expect(useEditor.getState().past.length).toBe(depth + 1);
      expect(toastSaid()).toBe('Moved to In progress');
      expect(floater()).toBeNull();
      await undoToast();
      expect(stored('0')).toEqual(['Extractions', 'Bond upper', 'Scaling']);
      expect(stored('1')).toEqual(['Hold', 'Check']);
    });

    it('a done step dragged into another stage keeps its tick and its date', () => {
      lift('p:0', 'Extractions', rowTop('p:1', 0) + 5);
      ptr(window, 'pointerup', 20, rowTop('p:1', 0) + 5);
      expect(stored('1')).toEqual(['Extractions', 'Hold', 'Check']);
      expect(marks()['p:1|extractions']).toEqual({ s: 'done', at: 1_700_000_000_000 });
      expect(marks()['p:0|extractions']).toBeUndefined();
      expect(rowNamed('p:1', 'Extractions').textContent).toContain('2023');
    });

    it('dropping on the header of a stage, or on a stage with no steps, is the end of that stage', () => {
      lift('p:0', 'Bond upper', BOX['p:1']!.top + 10); // the header of In progress
      expect(stageEl('p:1').querySelector('[data-drop-slot]')).not.toBeNull();
      ptr(window, 'pointerup', 20, BOX['p:1']!.top + 10);
      expect(stored('1')).toEqual(['Hold', 'Check', 'Bond upper']);

      lift('p:0', 'Scaling', BOX['p:2']!.top + 60); // Finishing has no list at all
      expect(stageEl('p:2').hasAttribute('data-drop-target')).toBe(true);
      expect(stageEl('p:2').querySelector('[data-drop-slot]')).not.toBeNull();
      ptr(window, 'pointerup', 20, BOX['p:2']!.top + 60);
      expect(stored('2')).toEqual(['Scaling']);
      expect(marks()['p:2|scaling']).toEqual({ s: 'skipped' });
    });

    it('dropping on nothing (between the cards) cancels, and so does Escape; nothing moves and nothing is said', () => {
      lift('p:0', 'Bond upper', 425); // the gap between the first and the second card
      expect(stageEl('p:1').hasAttribute('data-drop-target')).toBe(false);
      expect(rowNamed('p:0', 'Bond upper').className).not.toContain('size-0');
      ptr(window, 'pointerup', 20, 425);
      expect(stored('0')).toEqual(['Extractions', 'Bond upper', 'Scaling']);
      expect(toasts).not.toHaveBeenCalled();

      lift('p:0', 'Bond upper', rowTop('p:1', 0) + 5);
      act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
      ptr(window, 'pointerup', 20, rowTop('p:1', 0) + 5);
      expect(stored('0')).toEqual(['Extractions', 'Bond upper', 'Scaling']);
      expect(stored('1')).toEqual(['Hold', 'Check']);
      expect(stageEl('p:1').querySelector('[data-drop-slot]')).toBeNull();
      expect(floater()).toBeNull();
    });

    it('a drop inside its own stage is the list\'s own reordering, with no toast', () => {
      lift('p:0', 'Extractions', rowTop('p:0', 2) + 30);
      ptr(window, 'pointerup', 20, rowTop('p:0', 2) + 30);
      expect(stored('0')).toEqual(['Bond upper', 'Scaling', 'Extractions']);
      expect(toasts).not.toHaveBeenCalled();
    });

    it('the click after a drop is swallowed, and a pointer that rests over a row does not make the slot flip', () => {
      lift('p:0', 'Bond upper', rowTop('p:1', 0) + 20);
      const slots: number[] = [];
      for (let k = 0; k < 8; k++) {
        ptr(window, 'pointermove', 20, rowTop('p:1', 0) + 20 + (k % 2));
        const list = [...stageEl('p:1').querySelector('ul[aria-label]')!.children];
        slots.push(list.findIndex((li) => li.hasAttribute('data-drop-slot')));
      }
      expect(new Set(slots.slice(2)).size).toBe(1);
      ptr(window, 'pointerup', 20, rowTop('p:1', 0) + 20);
      click(rowNamed('p:1', 'Hold').querySelector('[data-chip-status]')!); // the click the browser sends after the release
      expect(marks()['p:1|hold']).toBeUndefined();
    });

    it('a finger holds ~350 ms and then drags into another stage', async () => {
      const from = rowTop('p:0', 1) + 20;
      ptr(mainOf('p:0', 'Bond upper'), 'pointerdown', 20, from, 'touch');
      await settle(450);
      expect(floater()).not.toBeNull();
      ptr(window, 'pointermove', 20, BOX['p:2']!.top + 60, 'touch');
      ptr(window, 'pointerup', 20, BOX['p:2']!.top + 60, 'touch');
      expect(stored('2')).toEqual(['Bond upper']);
      expect(stored('0')).toEqual(['Extractions', 'Scaling']);
    });
  });

  describe('in Plan and in the whole journey', () => {
    it('Plan drags a step into another stage too', async () => {
      await show('plan');
      lift('p:0', 'Bond upper', rowTop('p:1', 0) + 5);
      ptr(window, 'pointerup', 20, rowTop('p:1', 0) + 5);
      expect(stored('1')).toEqual(['Bond upper', 'Hold', 'Check']);
      expect(toastSaid()).toBe('Moved to In progress');
    });

    it('the whole journey (no mode) drags pills into another stage, has no "…" and no hint change', async () => {
      await show(undefined);
      expect(stageEl('p:0').querySelector('[data-chip-menu]')).toBeNull();
      expect(stageEl('p:0').querySelector('[data-group-menu]')).toBeNull();
      expect(host!.textContent).not.toContain('or drop it in another stage');
      lift('p:0', 'Bond upper', rowTop('p:1', 0) + 5);
      expect(stageEl('p:1').querySelector('[data-drop-slot]')).not.toBeNull();
      ptr(window, 'pointerup', 20, rowTop('p:1', 0) + 5);
      expect(stored('1')).toEqual(['Bond upper', 'Hold', 'Check']);
    });
  });

  it('the hint of Plan and Track says a step can also be dropped in another stage', async () => {
    await show('track');
    expect(host!.textContent).toContain('Hold a step and drag it to change the order, or drop it in another stage');
  });
});
