import { afterEach, describe, expect, it } from 'vitest';
import { QUIET_FOR_MS, isRightMoment, overlayOpen, readMoment, textFieldFocused, watchActivity, type MomentInputs } from './moment';

const calm: MomentInputs = { unsaved: false, fieldFocused: false, overlayOpen: false, pointerDown: false, dragging: false, idleMs: QUIET_FOR_MS };

describe('isRightMoment (pure)', () => {
  it('is right only when everything is calm and the dentist has been still for 1.5 seconds', () => {
    expect(QUIET_FOR_MS).toBe(1500);
    expect(isRightMoment(calm)).toBe(true);
    expect(isRightMoment({ ...calm, idleMs: 60_000 })).toBe(true);
  });
  it.each([
    ['unsaved typing or a save running', { unsaved: true }],
    ['a text field has the focus', { fieldFocused: true }],
    ['a dialog, menu or sheet is open', { overlayOpen: true }],
    ['a finger or button is down', { pointerDown: true }],
    ['a drag is running', { dragging: true }],
    ['the screen was touched a moment ago', { idleMs: QUIET_FOR_MS - 1 }],
    ['the screen was touched just now', { idleMs: 0 }],
  ] as [string, Partial<MomentInputs>][])('is not right when %s', (_why, over) => {
    expect(isRightMoment({ ...calm, ...over })).toBe(false);
  });
  it('the quiet time can be given', () => {
    expect(isRightMoment({ ...calm, idleMs: 400 }, 300)).toBe(true);
    expect(isRightMoment({ ...calm, idleMs: 200 }, 300)).toBe(false);
  });
});

describe('the browser reader', () => {
  let stop: (() => void) | null = null;
  afterEach(() => {
    stop?.();
    stop = null;
    document.body.innerHTML = '';
  });

  it('knows a text field from a button that has the focus', () => {
    document.body.innerHTML = '<input id="t" type="text"><input id="c" type="checkbox"><button id="b">x</button><textarea id="a"></textarea>';
    const focus = (id: string) => (document.getElementById(id) as HTMLElement).focus();
    expect(textFieldFocused()).toBe(false);
    focus('t');
    expect(textFieldFocused()).toBe(true);
    focus('c');
    expect(textFieldFocused()).toBe(false);
    focus('b');
    expect(textFieldFocused()).toBe(false);
    focus('a');
    expect(textFieldFocused()).toBe(true);
  });

  it('sees a dialog, a menu, a list or a sheet', () => {
    expect(overlayOpen()).toBe(false);
    for (const html of ['<div role="dialog"></div>', '<div role="alertdialog"></div>', '<div role="menu"></div>', '<ul role="listbox"></ul>', '<div aria-modal="true"></div>']) {
      document.body.innerHTML = html;
      expect(overlayOpen()).toBe(true);
    }
    document.body.innerHTML = '<div role="status"></div>';
    expect(overlayOpen()).toBe(false);
  });

  it('counts the time since the last touch or key, a finger that is down, and a drag; and is never calm before it is watching', () => {
    let t = 1_000_000;
    // Not watching yet: never calm.
    expect(readMoment(false, t).idleMs).toBe(0);
    stop = watchActivity(() => t);
    t += 5_000;
    expect(readMoment(false, t)).toMatchObject({ idleMs: 5_000, pointerDown: false, dragging: false, unsaved: false });

    t += 1_000;
    window.dispatchEvent(new Event('pointerdown'));
    expect(readMoment(false, t)).toMatchObject({ pointerDown: true, idleMs: 0 });
    t += 3_000;
    // Still down: not calm however long it has been.
    expect(isRightMoment(readMoment(false, t))).toBe(false);
    window.dispatchEvent(new Event('pointerup'));
    t += 2_000;
    expect(readMoment(false, t)).toMatchObject({ pointerDown: false, idleMs: 2_000 });
    expect(isRightMoment(readMoment(false, t))).toBe(true);

    window.dispatchEvent(new Event('keydown'));
    expect(readMoment(false, t).idleMs).toBe(0);
    t += 2_000;
    window.dispatchEvent(new Event('dragstart'));
    expect(readMoment(false, t).dragging).toBe(true);
    window.dispatchEvent(new Event('dragend'));
    expect(readMoment(false, t).dragging).toBe(false);
    expect(readMoment(true, t + 5_000).unsaved).toBe(true);
  });

  it('is shared: two watchers, the listeners go only when the last one stops', () => {
    const t = 5_000;
    const a = watchActivity(() => t);
    const b = watchActivity(() => t);
    a();
    window.dispatchEvent(new Event('pointerdown'));
    expect(readMoment(false, t).pointerDown).toBe(true);
    b();
    expect(readMoment(false, t).idleMs).toBe(0); // stopped: never calm
    window.dispatchEvent(new Event('pointerup'));
  });
});
