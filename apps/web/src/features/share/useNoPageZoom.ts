import { useEffect, useRef, useState, type RefObject } from 'react';
import { lightboxFromMessage } from './visit';

/** The viewport rule added while a picture of the case page is open full screen. */
export const NO_ZOOM = 'maximum-scale=1';

type Target = RefObject<HTMLElement | null>;

/**
 * Whether a picture is open full screen inside the case page that `frame` shows, from the page's own notice (see `LIGHTBOX_PROBE` in visit.ts). Only messages
 * from that frame's window count. False again when the frame goes away.
 */
export function useLightboxOpen(frame: RefObject<HTMLIFrameElement | null>): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const on = lightboxFromMessage(e.data);
      if (on !== null) setOpen(on);
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      setOpen(false);
    };
  }, [frame]);
  return open;
}

/**
 * While a photo is open full screen inside a frame, the pinch belongs to the photo and never to the app around it: a pinch there would zoom THIS page's
 * viewport (the frame cannot stop it from inside). So, while `on`:
 *  - the viewport rule gets `maximum-scale=1` added, and is put back exactly as it was when `on` ends or the component goes away;
 *  - the given elements (the wrapper of the page and the frame) get `touch-action: none` and `overscroll-behavior: contain`, then their own values back;
 *  - two-finger touch moves and Safari's pinch gestures on this document are cancelled.
 * One finger is left alone (it scrolls or taps as usual). Nothing happens while `on` is false.
 */
export function useNoPageZoom(on: boolean, ...targets: Target[]): void {
  const mine = useRef<Target[]>(targets);
  mine.current = targets;
  useEffect(() => {
    if (!on) return;
    const undo: Array<() => void> = [];

    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (meta) {
      const was = meta.getAttribute('content');
      if (was !== null) {
        meta.setAttribute('content', was + (was ? ',' : '') + NO_ZOOM);
        undo.push(() => meta.setAttribute('content', was));
      }
    }

    for (const t of mine.current) {
      const el = t.current;
      if (!el) continue;
      const { touchAction, overscrollBehavior } = el.style;
      el.style.touchAction = 'none';
      el.style.overscrollBehavior = 'contain';
      undo.push(() => {
        el.style.touchAction = touchAction;
        el.style.overscrollBehavior = overscrollBehavior;
      });
    }

    const twoFingers = (e: TouchEvent) => {
      if (e.touches.length > 1 && e.cancelable) e.preventDefault();
    };
    const gesture = (e: Event) => {
      if (e.cancelable) e.preventDefault();
    };
    const opt = { passive: false } as const;
    document.addEventListener('touchmove', twoFingers, opt);
    for (const n of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(n, gesture, opt);
    undo.push(() => {
      document.removeEventListener('touchmove', twoFingers);
      for (const n of ['gesturestart', 'gesturechange', 'gestureend']) document.removeEventListener(n, gesture);
    });

    return () => undo.reverse().forEach((u) => u());
  }, [on]);
}
