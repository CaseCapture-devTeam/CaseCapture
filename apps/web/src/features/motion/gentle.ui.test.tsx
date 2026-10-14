import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppConfig } from '@/features/appconfig/store';
import { Dialog, ToastHost, toast } from '@/ui/overlays';
import { Reveal } from '@/features/home/Reveal';
import { burstPlan, celebrate, gentleBurst } from '@/features/engagement/celebrate';
import { chooseMotion, osReducedMotionMedia } from './testkit';

/** One test per animated piece: it keeps moving on a phone that asks for less motion ("gentle"), and stands still only when Motion is Off. */

const confetti = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => null));
vi.mock('canvas-confetti', () => ({ default: confetti }));

const realMatchMedia = window.matchMedia;
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  confetti.mockClear();
  chooseMotion('auto');
  window.matchMedia = osReducedMotionMedia(true); // the phone says "less motion" (battery saver)
  useAppConfig.setState({ config: null });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  chooseMotion('auto');
  document.body.innerHTML = '';
});

function render(ui: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(ui));
}

const dialog = () => (
  <Dialog open onOpenChange={() => undefined} title="Hello" description="x">
    <p>body</p>
  </Dialog>
);

describe('celebrations (confetti)', () => {
  it('still play on a phone that asks for less motion, as a softer shower: fewer pieces, a narrower, slower throw, a lazy fall', async () => {
    expect(await celebrate('level')).toBe(true);
    expect(confetti).toHaveBeenCalledTimes(1);
    const arg = confetti.mock.calls[0]![0] as Record<string, number | boolean>;
    const full = burstPlan('level');
    expect(arg.particleCount).toBe(Math.round(full.particleCount * 0.5));
    expect(arg.spread).toBeLessThan(full.spread);
    expect(arg.startVelocity).toBeLessThan(full.startVelocity);
    expect(arg.gravity).toBeLessThan(1);
    expect(arg.disableForReducedMotion).toBe(false); // the app decides, not the library
  });

  it('are the full burst on a normal phone, and nothing at all only when Motion is Off', async () => {
    window.matchMedia = osReducedMotionMedia(false);
    expect(await celebrate('credits')).toBe(true);
    expect((confetti.mock.calls[0]![0] as Record<string, number>).particleCount).toBe(burstPlan('credits').particleCount);
    confetti.mockClear();
    chooseMotion('off');
    expect(await celebrate('credits')).toBe(false);
    expect(confetti).not.toHaveBeenCalled();
  });

  it('the gentle plan is derived from the full one, for every kind', () => {
    for (const kind of ['credits', 'firstExport', 'milestone', 'level'] as const) {
      const g = gentleBurst(burstPlan(kind));
      expect(g.particleCount).toBeLessThan(burstPlan(kind).particleCount);
      expect(g.ticks).toBeGreaterThan(burstPlan(kind).ticks);
    }
  });
});

describe('dialogs and toasts', () => {
  it('a dialog still rises into place in gentle motion, 12 px at most (full motion: 24 px), and fades', () => {
    render(dialog());
    const box = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(box).not.toBeNull();
    expect(box.style.opacity).toBe('0');
    expect(box.style.transform).toMatch(/translateY\(12px\)/);
  });

  it('a dialog with full motion rises 24 px', () => {
    window.matchMedia = osReducedMotionMedia(false);
    render(dialog());
    expect(document.body.querySelector<HTMLElement>('[role="dialog"]')!.style.transform).toMatch(/translateY\(24px\)/);
  });

  it('a toast still slides up a few pixels in gentle motion', () => {
    render(<ToastHost />);
    act(() => toast('Saved'));
    const t = document.body.querySelector<HTMLElement>('[role="status"]')!;
    expect(t.textContent).toBe('Saved');
    expect(t.style.opacity).toBe('0');
    expect(t.style.transform).toMatch(/translateY\(12px\)/);
  });
});

describe('the scroll reveals of the home page', () => {
  let callback: IntersectionObserverCallback | null = null;
  beforeEach(() => {
    callback = null;
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
      constructor(cb: IntersectionObserverCallback) {
        callback = cb;
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    };
  });
  afterEach(() => {
    delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
  });

  it('wait hidden and rise in once they are scrolled into view, on a phone that asks for less motion', () => {
    render(<Reveal i={2}>hello</Reveal>);
    const el = host!.firstElementChild as HTMLElement;
    expect(el.className).toContain('reveal');
    expect(el.className).not.toContain('reveal-in');
    act(() => callback!([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(el.className).toContain('reveal-in');
    expect(el.style.transitionDelay).toBe('160ms');
  });

  it('are not removed by Motion Off either (the content is there; the style sheet only drops the rise)', () => {
    chooseMotion('off');
    render(<Reveal>hello</Reveal>);
    expect(host!.textContent).toBe('hello');
    act(() => callback!([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect((host!.firstElementChild as HTMLElement).className).toContain('reveal-in');
  });
});
