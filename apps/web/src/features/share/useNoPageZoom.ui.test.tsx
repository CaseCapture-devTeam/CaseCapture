import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NO_ZOOM, useLightboxOpen, useNoPageZoom } from './useNoPageZoom';

const META = 'width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content';

let root: Root | null = null;
let host: HTMLElement | null = null;
let meta: HTMLMetaElement;

/** A wrapper and a frame, with the hook watching the frame's notices like the share page and the editor's preview do. */
function Probe({ frameOn }: { frameOn?: boolean }) {
  const wrap = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const open = useLightboxOpen(frame);
  useNoPageZoom(open, wrap, frame);
  return (
    <div ref={wrap} data-open={open ? '1' : '0'} style={{ touchAction: 'pan-y' }}>
      {frameOn !== false && <iframe ref={frame} title="case" />}
    </div>
  );
}

async function render(el: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(el));
}
const wrap = () => host!.querySelector('div')!;
const frame = () => host!.querySelector('iframe')!;
const say = (data: unknown, source?: unknown) => act(() => void window.dispatchEvent(new MessageEvent('message', { data, source: (source ?? frame().contentWindow) as MessageEventSource })));
const content = () => meta.getAttribute('content');
const touch = (type: string, n: number) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'touches', { value: Array.from({ length: n }, () => ({})) });
  document.body.dispatchEvent(e);
  return e;
};
const pinchGesture = (type: string) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  document.body.dispatchEvent(e);
  return e;
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  meta = document.createElement('meta');
  meta.name = 'viewport';
  meta.content = META;
  document.head.appendChild(meta);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  meta.remove();
});

describe('the app around an open photo must not zoom', () => {
  it('does nothing until a photo is open', async () => {
    await render(<Probe />);
    expect(content()).toBe(META);
    expect(wrap().style.touchAction).toBe('pan-y');
    expect(touch('touchmove', 2).defaultPrevented).toBe(false);
    expect(pinchGesture('gesturestart').defaultPrevented).toBe(false);
  });

  it('while a photo is open: the viewport asks for a scale of 1, the wrapper and the frame own the touches, two fingers and pinch gestures are cancelled', async () => {
    await render(<Probe />);
    await say({ t: 'cc-lb', on: true });
    expect(wrap().dataset.open).toBe('1');
    expect(content()).toBe(META + ',' + NO_ZOOM);
    expect(wrap().style.touchAction).toBe('none');
    expect(wrap().style.overscrollBehavior).toBe('contain');
    expect(frame().style.touchAction).toBe('none');
    expect(frame().style.overscrollBehavior).toBe('contain');
    expect(touch('touchmove', 2).defaultPrevented).toBe(true);
    expect(touch('touchmove', 1).defaultPrevented).toBe(false); // one finger scrolls what it may
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) expect(pinchGesture(t).defaultPrevented, t).toBe(true);
    // closed again: everything back exactly as it was (the wrapper's own touch-action too)
    await say({ t: 'cc-lb', on: false });
    expect(content()).toBe(META);
    expect(wrap().style.touchAction).toBe('pan-y');
    expect(wrap().style.overscrollBehavior).toBe('');
    expect(frame().style.touchAction).toBe('');
    expect(touch('touchmove', 2).defaultPrevented).toBe(false);
    expect(pinchGesture('gesturestart').defaultPrevented).toBe(false);
  });

  it('listens only to its own frame, and only to its own kind of message', async () => {
    await render(<Probe />);
    await say({ t: 'cc-lb', on: true }, window); // not the frame
    await say({ t: 'cc-scroll', pct: 40 });
    await say({ t: 'cc-lb', on: 'yes' });
    expect(content()).toBe(META);
    expect(wrap().dataset.open).toBe('0');
  });

  it('puts everything back and stops listening when the component goes away with a photo open', async () => {
    await render(<Probe />);
    await say({ t: 'cc-lb', on: true });
    expect(content()).toBe(META + ',' + NO_ZOOM);
    await act(async () => root!.unmount());
    root = null;
    expect(content()).toBe(META);
    expect(touch('touchmove', 2).defaultPrevented).toBe(false);
    expect(pinchGesture('gesturestart').defaultPrevented).toBe(false);
    // a late message from the old frame changes nothing
    window.dispatchEvent(new MessageEvent('message', { data: { t: 'cc-lb', on: true } }));
    expect(content()).toBe(META);
  });

  it('a photo opened twice in a row adds the rule once, and a page with no viewport rule is left alone', async () => {
    await render(<Probe />);
    await say({ t: 'cc-lb', on: true });
    await say({ t: 'cc-lb', on: true });
    expect(content()).toBe(META + ',' + NO_ZOOM);
    meta.remove();
    await say({ t: 'cc-lb', on: false });
    await say({ t: 'cc-lb', on: true });
    expect(document.querySelector('meta[name="viewport"]')).toBeNull();
    expect(wrap().style.touchAction).toBe('none');
  });
});
