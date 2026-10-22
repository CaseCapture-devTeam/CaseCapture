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
import { installStageLayout } from '@/test/stageLayout';
import { blankCase } from '../repo';
import { deriveJourney } from '../journey';
import { JourneyStep, type JourneyMode } from './JourneyStep';

/**
 * Track steps move by the same gesture as Plan's: a mouse drags after a few px, a finger holds ~350 ms and then drags, Alt+Arrow moves the focused one. The
 * tick, the date and the "…" keep their own taps (a press that starts on them is never a drag), and a drag never ticks anything or opens a menu on release.
 */
vi.setConfig({ testTimeout: 20000 });
vi.mock('@/features/specialist/api', () => ({ searchDentists: vi.fn(), sendStageNotice: vi.fn() }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
const origRect = HTMLLIElement.prototype.getBoundingClientRect;
let unstage: (() => void) | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  unstage = installStageLayout(); // the stage card is as big as the page: a drop anywhere is in the step's own stage
  userId = `journey-track-drag-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  applyDir('en');
  Element.prototype.scrollIntoView = vi.fn();
  usePagePrompt.getState().disarm();
  installFrames();
  // The rows of a stage: 40 px tall, one under the other every 50 px, in their current DOM order.
  HTMLLIElement.prototype.getBoundingClientRect = function (this: HTMLLIElement) {
    const y = [...this.parentElement!.children].indexOf(this) * 50;
    return { left: 0, right: 300, top: y, bottom: y + 40, width: 300, height: 40, x: 0, y, toJSON: () => ({}) } as DOMRect;
  };
});
afterEach(async () => {
  HTMLLIElement.prototype.getBoundingClientRect = origRect;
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
});

const sp = getSpecialty('ortho');
/** Extractions (done, with a date, teeth and a photo link), Bond upper (planned, teeth), Scaling (skipped). Bond upper is next. */
function newCase(): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }, { text: 'Scaling', hl: false }], '1': [] };
  c.journey = {
    v: 1,
    marks: { 'p:0|extractions': { s: 'done', at: 1_700_000_000_000 }, 'p:0|scaling': { s: 'skipped' } },
    photos: { 'p:0|extractions': [{ id: 'ph1', r: 'd' }] },
    teeth: { 'p:0|extractions': ['14'], 'p:0|bond upper': ['11'] },
  };
  return c;
}
async function show(mode: JourneyMode | undefined) {
  useEditor.setState({ c: newCase(), photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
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
const stageEl = () => host!.querySelector<HTMLElement>('[data-stage="p:0"]')!;
const rowsOf = () => [...stageEl().querySelectorAll<HTMLLIElement>('ul > li')].filter((li) => li.querySelector('[data-chip-main]'));
const stepsOf = () => store().steps['0']!.map((x) => x.text);
const statuses = () => rowsOf().map((li) => li.querySelector('[data-chip-status]')!.getAttribute('data-chip-status'));
const nextRow = () => rowsOf().findIndex((li) => li.querySelector('[data-row-word]')?.textContent === 'Next');
const mainOf = (i: number) => rowsOf()[i]!.querySelector<HTMLElement>('[data-chip-main]')!;
const tickOf = (i: number) => rowsOf()[i]!.querySelector<HTMLButtonElement>('[data-chip-status]')!;
const menuOf = (i: number) => rowsOf()[i]!.querySelector<HTMLButtonElement>('[data-chip-menu]')!;
const marks = () => store().journey?.marks ?? {};
const floater = () => document.body.querySelector('body > .fixed');
const ptr = (target: EventTarget, type: string, x: number, y: number, pointerType = 'mouse') =>
  act(() => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: pointerType } });
    target.dispatchEvent(e);
    if (type === 'pointermove') flushFrame(); // the gesture reads the pointer once per frame
  });
const key = (el: Element, k: string, init: KeyboardEventInit = {}) =>
  act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })));
const click = (el: Element) => act(() => void (el as HTMLElement).click());
/** Hold the mouse on `from`, drag to `y` (the middle of a row is its top + 20) and let go there. */
function mouseDrag(from: Element, y: number) {
  ptr(from, 'pointerdown', 20, 20);
  ptr(window, 'pointermove', 20, y);
  ptr(window, 'pointerup', 20, y);
}

describe('Track: drag a step to a new place', () => {
  beforeEach(() => show('track'));

  it('shows the same hint line as Plan, and the rows can be picked up (touch-pan-y so a swipe still scrolls)', () => {
    expect(host!.textContent).toContain('Hold a step and drag it to change the order');
    expect(host!.querySelector('[data-journey-mode="track"]')).not.toBeNull();
    expect(mainOf(0).parentElement!.className).toContain('touch-pan-y');
    expect(mainOf(0).getAttribute('aria-keyshortcuts')).toBe('Alt+ArrowLeft Alt+ArrowRight');
  });

  it('a mouse drag moves the first step to the end; ticks, dates, teeth and photos stay with their steps, and "Next" stays on Bond upper', () => {
    expect(nextRow()).toBe(1);
    mouseDrag(mainOf(0), 120);
    expect(stepsOf()).toEqual(['Bond upper', 'Scaling', 'Extractions']);
    expect(rowsOf().map((li) => li.querySelector('[data-chip-menu]')!.getAttribute('aria-label'))).toEqual(['More for Bond upper', 'More for Scaling', 'More for Extractions']);
    expect(statuses()).toEqual(['planned', 'skipped', 'done']);
    expect(nextRow()).toBe(0); // the marker follows its step
    expect(marks()['p:0|extractions']).toEqual({ s: 'done', at: 1_700_000_000_000 });
    expect(marks()['p:0|scaling']).toEqual({ s: 'skipped' });
    const view = deriveJourney(store(), sp).stages[0]!.steps;
    expect(view.map((s) => [s.text, s.status, s.teeth, s.photos.length])).toEqual([
      ['Bond upper', 'planned', ['11'], 0],
      ['Scaling', 'skipped', [], 0],
      ['Extractions', 'done', ['14'], 1],
    ]);
    // the row shows its date again, now at the bottom
    expect(rowsOf()[2]!.textContent).toContain('2023');
    expect(floater()).toBeNull();
  });

  it('a press that starts on the step name moves nothing until the mouse has travelled a few px', () => {
    ptr(mainOf(1), 'pointerdown', 20, 70);
    ptr(window, 'pointermove', 22, 70);
    expect(floater()).toBeNull();
    ptr(window, 'pointerup', 22, 70);
    expect(stepsOf()).toEqual(['Extractions', 'Bond upper', 'Scaling']);
  });

  it('letting go does not tick the step under the pointer, and the click that follows the drop is swallowed', () => {
    const before = JSON.stringify(marks());
    ptr(mainOf(0), 'pointerdown', 20, 20);
    ptr(window, 'pointermove', 20, 120);
    expect(floater()).not.toBeNull();
    ptr(window, 'pointerup', 20, 120);
    // after the drop the browser sends a click; whatever row it lands on (its tick, its "…") it counts for nothing
    click(tickOf(2));
    click(tickOf(0));
    click(menuOf(1));
    expect(JSON.stringify(marks())).toBe(before);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it('a press on the tick, the date or the "…" is never a drag; the tick is still one tap', async () => {
    for (const el of [tickOf(1), menuOf(1), rowsOf()[0]!.querySelector('input[type="date"]')!]) {
      ptr(el, 'pointerdown', 20, 70);
      ptr(window, 'pointermove', 20, 170);
      expect(floater()).toBeNull();
      ptr(window, 'pointerup', 20, 170);
    }
    expect(stepsOf()).toEqual(['Extractions', 'Bond upper', 'Scaling']);
    await click(tickOf(1));
    expect(marks()['p:0|bond upper']?.s).toBe('done');
    expect(rowsOf()[1]!.querySelector('[data-chip-status]')).toBe(tickOf(1)); // same element, same place
    expect(stepsOf()).toEqual(['Extractions', 'Bond upper', 'Scaling']);
  });

  it('Escape puts the step back', () => {
    ptr(mainOf(0), 'pointerdown', 20, 20);
    ptr(window, 'pointermove', 20, 120);
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    ptr(window, 'pointerup', 20, 120);
    expect(stepsOf()).toEqual(['Extractions', 'Bond upper', 'Scaling']);
    expect(floater()).toBeNull();
  });

  it('a finger holds ~350 ms and then drags; moving before that is a scroll and moves nothing', async () => {
    ptr(mainOf(0), 'pointerdown', 20, 20, 'touch');
    ptr(window, 'pointermove', 20, 60, 'touch'); // further than 8 px before the hold: a scroll
    await settle(450);
    ptr(window, 'pointermove', 20, 120, 'touch');
    ptr(window, 'pointerup', 20, 120, 'touch');
    expect(stepsOf()).toEqual(['Extractions', 'Bond upper', 'Scaling']);

    ptr(mainOf(0), 'pointerdown', 20, 20, 'touch');
    await settle(450);
    expect(floater()).not.toBeNull(); // picked up
    ptr(window, 'pointermove', 20, 120, 'touch');
    ptr(window, 'pointerup', 20, 120, 'touch');
    expect(stepsOf()).toEqual(['Bond upper', 'Scaling', 'Extractions']);
    expect(statuses()).toEqual(['planned', 'skipped', 'done']);
  });

  it('a finger resting on the tick does not pick the step up', async () => {
    ptr(tickOf(0), 'pointerdown', 20, 20, 'touch');
    await settle(450);
    expect(floater()).toBeNull();
    ptr(window, 'pointerup', 20, 20, 'touch');
  });

  it('Alt+Arrow on the step moves it one place and keeps focus on it; the ends stay put', async () => {
    await act(async () => mainOf(1).focus());
    await key(mainOf(1), 'ArrowRight', { altKey: true });
    expect(stepsOf()).toEqual(['Extractions', 'Scaling', 'Bond upper']);
    expect(statuses()).toEqual(['done', 'skipped', 'planned']);
    expect(nextRow()).toBe(2);
    expect(document.activeElement).toBe(mainOf(2));
    expect(host!.textContent).toContain('Moved to position 3 of 3');
    await key(mainOf(2), 'ArrowRight', { altKey: true }); // already last
    expect(stepsOf()).toEqual(['Extractions', 'Scaling', 'Bond upper']);
    await key(mainOf(2), 'ArrowLeft', { altKey: true });
    await key(mainOf(1), 'ArrowLeft', { altKey: true });
    expect(stepsOf()).toEqual(['Bond upper', 'Extractions', 'Scaling']);
    expect(marks()['p:0|extractions']).toEqual({ s: 'done', at: 1_700_000_000_000 });
  });

  it('Alt+Arrow works from the tick button too, and the tick keeps its own state', async () => {
    await act(async () => tickOf(0).focus());
    await key(tickOf(0), 'ArrowRight', { altKey: true });
    expect(stepsOf()).toEqual(['Bond upper', 'Extractions', 'Scaling']);
    expect(statuses()).toEqual(['planned', 'done', 'skipped']);
  });

  it('a plain arrow key without Alt moves nothing', async () => {
    await key(mainOf(0), 'ArrowRight');
    expect(stepsOf()).toEqual(['Extractions', 'Bond upper', 'Scaling']);
  });

  it('the "…" menu has no Move up or Move down any more (dragging and Alt+Arrow are the ways), but Edit name, Teeth, Move to stage… and Remove', async () => {
    await act(async () => void menuOf(0).dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true })));
    expect([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((i) => i.textContent)).toEqual(['Edit name', 'Teeth', 'Care after this step…', 'Move to stage…', 'Remove']);
  });

  it('a row being renamed cannot be picked up', async () => {
    await act(async () => void menuOf(0).dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true })));
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === 'Edit name')!);
    await settle();
    const edit = stageEl().querySelector<HTMLInputElement>('input[aria-label="Edit"]')!;
    ptr(edit, 'pointerdown', 20, 20);
    ptr(window, 'pointermove', 20, 120);
    expect(floater()).toBeNull();
    ptr(window, 'pointerup', 20, 120);
    expect(stepsOf()).toEqual(['Extractions', 'Bond upper', 'Scaling']);
  });
});

describe('Track in Arabic (right to left)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await show('track');
  });

  it('Alt+ArrowLeft moves a step later (the arrows are mirrored), and a mouse drag works', async () => {
    await key(mainOf(0), 'ArrowLeft', { altKey: true });
    expect(stepsOf()).toEqual(['Bond upper', 'Extractions', 'Scaling']);
    expect(statuses()).toEqual(['planned', 'done', 'skipped']);
    await key(mainOf(1), 'ArrowRight', { altKey: true });
    expect(stepsOf()).toEqual(['Extractions', 'Bond upper', 'Scaling']);
    mouseDrag(mainOf(0), 120);
    expect(stepsOf()).toEqual(['Bond upper', 'Scaling', 'Extractions']);
  });

  it('shows the hint line in Arabic', () => {
    expect(host!.textContent).toContain(i18n.t('cycle.reorderHint'));
  });
});

describe('the whole journey (no mode) and Plan are as they were', () => {
  it('the classic journey still lets steps be dragged and has no row menu', async () => {
    await show(undefined);
    expect(stageEl().querySelector('[aria-keyshortcuts]')).not.toBeNull();
    expect(stageEl().querySelector('[data-chip-menu]')).toBeNull();
    const li = stageEl().querySelectorAll<HTMLLIElement>('ul > li')[0]!;
    ptr(li.querySelector('[data-chip-main]')!, 'pointerdown', 20, 20);
    ptr(window, 'pointermove', 20, 120);
    ptr(window, 'pointerup', 20, 120);
    expect(stepsOf()).toEqual(['Bond upper', 'Scaling', 'Extractions']);
  });

  it('Plan still drags', async () => {
    await show('plan');
    ptr(mainOf(0), 'pointerdown', 20, 20);
    ptr(window, 'pointermove', 20, 120);
    ptr(window, 'pointerup', 20, 120);
    expect(stepsOf()).toEqual(['Bond upper', 'Scaling', 'Extractions']);
  });
});
