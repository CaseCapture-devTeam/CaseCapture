import { useSyncExternalStore } from 'react';
import { isCoarsePointer } from '@/lib/hooks';

/**
 * Keeps the field being typed in visible when the on-screen keyboard opens (phones and tablets only).
 * Started once from main.tsx. It does nothing on desktop and where `visualViewport` is not supported.
 */

/** The keyboard counts as open when the visible height drops below this share of the window height. */
export const KEYBOARD_RATIO = 0.75;

export const isTextTarget = (el: Element | null): el is HTMLElement => {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !/^(button|checkbox|radio|submit|reset|file|range|color|image|hidden)$/.test(el.type);
  return false;
};

/** Is any part of the rect outside the visible viewport (below the keyboard, or under the top edge)? */
export function isObscured(rect: { top: number; bottom: number }, vv: { height: number; offsetTop: number }, margin = 8): boolean {
  return rect.bottom > vv.offsetTop + vv.height - margin || rect.top < vv.offsetTop + margin;
}

/** Open when the visible height drops below KEYBOARD_RATIO of the tallest height seen (or the window height). */
export function keyboardIsOpen(visibleHeight: number | null | undefined, referenceHeight: number): boolean {
  return visibleHeight != null && referenceHeight > 0 && visibleHeight < referenceHeight * KEYBOARD_RATIO;
}

// Android with interactive-widget=resizes-content shrinks the window itself, so innerHeight alone cannot tell:
// remember the tallest visible height for this width (a new width = rotation = start over).
let baseline = { w: 0, h: 0 };
function referenceHeight(vv: VisualViewport): number {
  if (Math.round(vv.width) !== baseline.w) baseline = { w: Math.round(vv.width), h: 0 };
  baseline.h = Math.max(baseline.h, vv.height);
  return Math.max(baseline.h, window.innerHeight);
}

let started = false;

export function startKeyboardSafe(): () => void {
  if (started || typeof window === 'undefined' || !window.visualViewport || !isCoarsePointer()) return () => {};
  started = true;
  const vv = window.visualViewport;
  let timer: number | undefined;

  const reveal = () => {
    const el = document.activeElement;
    if (!isTextTarget(el)) return;
    if (!isObscured(el.getBoundingClientRect(), vv)) return;
    const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  };
  // The keyboard animates open over a few hundred ms and fires many resizes: act once it settles.
  const soon = (ms: number) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(reveal, ms);
  };
  const onFocusIn = (e: FocusEvent) => {
    if (isTextTarget(e.target as Element)) soon(250);
  };
  const onResize = () => soon(120);

  document.addEventListener('focusin', onFocusIn);
  vv.addEventListener('resize', onResize);
  return () => {
    started = false;
    window.clearTimeout(timer);
    document.removeEventListener('focusin', onFocusIn);
    vv.removeEventListener('resize', onResize);
  };
}

const subscribe = (cb: () => void) => {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  if (!vv) return () => {};
  vv.addEventListener('resize', cb);
  return () => vv.removeEventListener('resize', cb);
};
const snapshot = () =>
  isCoarsePointer() && !!window.visualViewport && keyboardIsOpen(window.visualViewport.height, referenceHeight(window.visualViewport));

/** True while the on-screen keyboard is covering a good part of the screen (touch devices only). */
export function useKeyboardOpen(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
