/**
 * "Is this a good moment to swap the open case for the newer copy from the other device?" The editor is replaced under the dentist's hands, so it
 * only happens when they are plainly not in the middle of something. The judgement is one small pure function (`isRightMoment`); `readMoment` reads
 * its inputs from the browser, and `watchActivity` keeps the few facts the browser cannot answer later (when the dentist last touched the screen or
 * keyboard, whether a finger or button is down).
 */

/** The dentist has not touched the screen or the keyboard for this long. */
export const QUIET_FOR_MS = 1_500;

export interface MomentInputs {
  /** The editor has typing that is not saved yet, is saving right now, or its last save failed. */
  unsaved: boolean;
  /** A text field has the focus (a keyboard may be open, a word may be half typed). */
  fieldFocused: boolean;
  /** A dialog, pop-up, menu, list or bottom sheet is open. */
  overlayOpen: boolean;
  /** A finger, pen or mouse button is down. */
  pointerDown: boolean;
  /** A drag is running (a photo or a chip being moved). */
  dragging: boolean;
  /** Milliseconds since the last touch, key press, scroll or click. */
  idleMs: number;
}

/** True only when every one of these is calm. */
export function isRightMoment(i: MomentInputs, quietForMs: number = QUIET_FOR_MS): boolean {
  return !i.unsaved && !i.fieldFocused && !i.overlayOpen && !i.pointerDown && !i.dragging && i.idleMs >= quietForMs;
}

/* ------------------------------ the browser reader ------------------------------ */

/** Inputs that do not take a text: buttons and toggles keep the focus after a tap, which says nothing about typing. */
const NO_TEXT_INPUT = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'image', 'color']);

// (The full-screen photo viewer and the floating panels of the tooth charts are not all marked as dialogs: they are named here too.)
const OVERLAY_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [aria-modal="true"], [data-lightbox], [data-radix-popper-content-wrapper]';

/** Does a text field of the page have the focus? */
export function textFieldFocused(doc: Document = document): boolean {
  const a = doc.activeElement as HTMLElement | null;
  if (!a || a === doc.body) return false;
  if (a.isContentEditable) return true;
  if (a.tagName === 'TEXTAREA' || a.tagName === 'SELECT') return true;
  return a.tagName === 'INPUT' && !NO_TEXT_INPUT.has((a as HTMLInputElement).type);
}

/** Is a dialog, menu, list or sheet on the page right now? */
export const overlayOpen = (doc: Document = document): boolean => doc.querySelector(OVERLAY_SELECTOR) !== null;

let lastActivity = 0;
let down = false;
let dragging = false;
let watching = 0;
let stopWatching: (() => void) | null = null;

const ACTIVITY = ['pointerdown', 'pointerup', 'keydown', 'keyup', 'touchstart', 'touchmove', 'touchend', 'wheel', 'scroll', 'input'] as const;

/**
 * Start noting the dentist's activity (counted: every caller that starts it must stop it; the listeners are shared). Without it the reader below
 * says "just touched" would be wrong, so the app starts it together with the Drive engine.
 */
export function watchActivity(now: () => number = Date.now): () => void {
  if (typeof window === 'undefined') return () => undefined;
  if (watching++ === 0) {
    lastActivity = now();
    const touch = () => void (lastActivity = now());
    const press = () => {
      down = true;
      touch();
    };
    const release = () => {
      down = false;
      touch();
    };
    const dragStart = () => void (dragging = true);
    const dragEnd = () => {
      dragging = false;
      touch();
    };
    for (const ev of ACTIVITY) window.addEventListener(ev, touch, { capture: true, passive: true });
    window.addEventListener('pointerdown', press, { capture: true, passive: true });
    for (const ev of ['pointerup', 'pointercancel', 'touchend', 'touchcancel', 'mouseup', 'blur']) window.addEventListener(ev, release, { capture: true, passive: true });
    window.addEventListener('dragstart', dragStart, { capture: true });
    for (const ev of ['dragend', 'drop']) window.addEventListener(ev, dragEnd, { capture: true });
    stopWatching = () => {
      for (const ev of ACTIVITY) window.removeEventListener(ev, touch, { capture: true });
      window.removeEventListener('pointerdown', press, { capture: true });
      for (const ev of ['pointerup', 'pointercancel', 'touchend', 'touchcancel', 'mouseup', 'blur']) window.removeEventListener(ev, release, { capture: true });
      window.removeEventListener('dragstart', dragStart, { capture: true });
      for (const ev of ['dragend', 'drop']) window.removeEventListener(ev, dragEnd, { capture: true });
      down = false;
      dragging = false;
    };
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    if (--watching === 0) {
      stopWatching?.();
      stopWatching = null;
    }
  };
}

/** The inputs of `isRightMoment` as the page is right now. `unsaved`: the editor's save state. */
export function readMoment(unsaved: boolean, now: number = Date.now()): MomentInputs {
  return {
    unsaved,
    fieldFocused: textFieldFocused(),
    overlayOpen: overlayOpen(),
    pointerDown: down,
    dragging,
    // Not watching (a test, or before the app started it): never "calm", so nothing is replaced on a guess.
    idleMs: watching > 0 ? Math.max(0, now - lastActivity) : 0,
  };
}
