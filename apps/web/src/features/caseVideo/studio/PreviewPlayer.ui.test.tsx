import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { makePhoto } from '@/features/drive/fakeDrive';
import { buildStoryboard } from '@/features/export/video/storyboard';
import { EN_INPUT } from '@/features/export/video/testKit';
import { FRAME_MS, PreviewPlayer, START_AT } from './PreviewPlayer';

/** The live preview: it draws the film's frames, plays, pauses, moves through the film, and stops by itself when it is not seen. The drawing machine is replaced by a recorder. */

const rig = vi.hoisted(() => ({
  show: vi.fn(),
  paint: vi.fn(),
  dispose: vi.fn(),
  create: vi.fn(),
  loadPhoto: null as null | ((id: string) => Promise<Blob | null>),
}));
vi.mock('@/features/export/video/preview', () => ({ createPreview: rig.create }));

let root: Root | null = null;
let host: HTMLElement | null = null;
let rafQueue: Array<(now: number) => void> = [];
let clock = 0;
let observer: { cb: (entries: { isIntersecting: boolean }[]) => void } | null = null;

const sb = buildStoryboard(EN_INPUT, { format: 'story' });
const sq = buildStoryboard(EN_INPUT, { format: 'square' });
const photos = [makePhoto('c1', 0), makePhoto('c1', 1)];

async function render(props: Partial<Parameters<typeof PreviewPlayer>[0]> = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<PreviewPlayer board={sb} photos={photos} logo={null} held={false} {...props} />));
  await act(async () => void (await Promise.resolve()));
}
const rerender = async (props: Partial<Parameters<typeof PreviewPlayer>[0]>) => {
  await act(async () => root!.render(<PreviewPlayer board={sb} photos={photos} logo={null} held={false} {...props} />));
  await act(async () => void (await Promise.resolve()));
};
/** Run the animation frames queued so far, `ms` milliseconds later each. */
async function frames(n: number, ms = 40) {
  for (let i = 0; i < n; i++) {
    clock += ms;
    const now = clock;
    const queued = rafQueue;
    rafQueue = [];
    await act(async () => queued.forEach((cb) => cb(now)));
  }
}
const q = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const lastPaint = () => (rig.paint.mock.calls.at(-1) as [number] | undefined)?.[0];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  rafQueue = [];
  clock = 1000;
  observer = null;
  rig.show.mockReset().mockResolvedValue(undefined);
  rig.paint.mockReset();
  rig.dispose.mockReset();
  rig.create.mockReset().mockImplementation((_canvas: unknown, deps: { loadPhoto: (id: string) => Promise<Blob | null> }) => {
    rig.loadPhoto = deps.loadPhoto;
    return { show: rig.show, paint: rig.paint, dispose: rig.dispose, duration: sb.duration, ready: true };
  });
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('requestAnimationFrame', (cb: (now: number) => void) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {
    rafQueue = [];
  });
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
        observer = { cb };
      }
      observe() {}
      disconnect() {}
    },
  );
  URL.createObjectURL = vi.fn(() => 'blob:x');
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the preview draws the film', () => {
  it('shows the film at the moment where the clinic is on screen, draws it, and starts playing', async () => {
    await render();
    expect(rig.show).toHaveBeenCalledWith(sb);
    expect(lastPaint()).toBeCloseTo(START_AT, 2);
    expect(q('studio-preview')!.getAttribute('data-status')).toBe('ready');
    expect(q('studio-preview')!.getAttribute('data-playing')).toBe('true');
    expect(q('preview-toggle')!.getAttribute('aria-label')).toBe('Pause');
    expect(q('preview-canvas')!.getAttribute('role')).toBe('img');
  });

  it('says it is getting ready before the film is there, and says plainly when it cannot be drawn', async () => {
    await render({ board: null });
    expect(q('preview-state')!.textContent).toContain('Getting your preview ready');
    expect((q('preview-toggle') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => root!.unmount());
    host!.remove();
    rig.show.mockRejectedValue(new Error('no canvas'));
    await render();
    expect(q('studio-preview')!.getAttribute('data-status')).toBe('error');
    expect(q('preview-state')!.textContent).toContain('could not be drawn here');
  });

  it('gives the drawing machine the case pictures (thumbnails), nothing else', async () => {
    await render();
    const blob = await rig.loadPhoto!(photos[0]!.id);
    expect(blob).toBe(photos[0]!.thumb);
    expect(await rig.loadPhoto!('not-a-photo')).toBeNull();
  });
});

describe('playing, pausing and moving through it', () => {
  it('plays on the clock, at most about thirty frames a second, and stops at the end of the film', async () => {
    await render();
    rig.paint.mockClear();
    await frames(5, 40);
    expect(rig.paint.mock.calls.length).toBe(5);
    const t = lastPaint()!;
    expect(t).toBeCloseTo(START_AT + 5 * 0.04, 1);
    // frames that come faster than the limit are skipped, but time still moves
    rig.paint.mockClear();
    await frames(6, FRAME_MS / 3);
    expect(rig.paint.mock.calls.length).toBeLessThan(6);
    // the end
    await frames(1, (sb.duration + 5) * 1000);
    expect(lastPaint()).toBe(sb.duration);
    expect(q('studio-preview')!.getAttribute('data-playing')).toBe('false');
    expect(q('preview-toggle')!.getAttribute('aria-label')).toBe('Play again');
  });

  it('Pause stops the clock; Play carries on from the same moment; Play again starts over', async () => {
    await render();
    await frames(3);
    await act(async () => q('preview-toggle')!.click());
    expect(q('studio-preview')!.getAttribute('data-playing')).toBe('false');
    const stopped = lastPaint()!;
    rig.paint.mockClear();
    await frames(4);
    expect(rig.paint).not.toHaveBeenCalled();
    await act(async () => q('preview-toggle')!.click());
    await frames(2);
    expect(lastPaint()!).toBeGreaterThan(stopped);
    await frames(1, (sb.duration + 5) * 1000);
    await act(async () => q('preview-toggle')!.click());
    expect(rig.paint.mock.calls.some((c) => c[0] === 0)).toBe(true);
    expect(q('studio-preview')!.getAttribute('data-playing')).toBe('true');
  });

  it('the bar moves through the film: it pauses, draws that moment, and says where it is', async () => {
    await render();
    const bar = q('preview-scrub') as HTMLInputElement;
    expect(bar.max).toBe(String(sb.duration));
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(bar, '12.5');
      bar.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(lastPaint()).toBe(12.5);
    expect(q('studio-preview')!.getAttribute('data-playing')).toBe('false');
    expect(bar.getAttribute('aria-valuetext')).toBe(`0:13 of 0:${Math.round(sb.duration)}`);
    expect(bar.getAttribute('aria-label')).toBe('Move through the video');
  });

  it('every change the dentist makes is drawn at once, at the same moment of the film', async () => {
    await render();
    await act(async () => q('preview-toggle')!.click());
    await act(async () => {
      const bar = q('preview-scrub') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(bar, '9');
      bar.dispatchEvent(new Event('input', { bubbles: true }));
    });
    rig.paint.mockClear();
    await rerender({ board: sq });
    expect(rig.show).toHaveBeenLastCalledWith(sq);
    expect(lastPaint()).toBe(9);
    // a shorter film pulls the moment back inside it
    const short = { ...sq, duration: 4 };
    await rerender({ board: short });
    expect(lastPaint()).toBe(4);
  });
});

describe('it stops by itself', () => {
  it('while the video is being made (held)', async () => {
    await render();
    await rerender({ held: true });
    rig.paint.mockClear();
    await frames(4);
    expect(rig.paint).not.toHaveBeenCalled();
    await rerender({ held: false });
    await frames(2);
    expect(rig.paint).toHaveBeenCalled();
  });

  it('when it is scrolled out of sight, and it does not start again by itself', async () => {
    await render();
    expect(observer).not.toBeNull();
    await act(async () => observer!.cb([{ isIntersecting: false }]));
    expect(q('studio-preview')!.getAttribute('data-playing')).toBe('false');
    await act(async () => observer!.cb([{ isIntersecting: true }]));
    expect(q('studio-preview')!.getAttribute('data-playing')).toBe('false');
    rig.paint.mockClear();
    await frames(3);
    expect(rig.paint).not.toHaveBeenCalled();
  });

  it('when the page is hidden', async () => {
    await render();
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    expect(q('studio-preview')!.getAttribute('data-playing')).toBe('false');
    spy.mockRestore();
  });

  it('lets go of the drawing machine when the studio closes', async () => {
    await render();
    await act(async () => root!.unmount());
    root = null;
    expect(rig.dispose).toHaveBeenCalledTimes(1);
  });
});

describe('Arabic', () => {
  it('names the controls in Arabic', async () => {
    await i18n.changeLanguage('ar');
    await render();
    expect(q('preview-toggle')!.getAttribute('aria-label')).toBe('إيقاف مؤقت');
    expect(q('preview-scrub')!.getAttribute('aria-label')).toBe('تحرّك داخل الفيديو');
    expect(q('preview-canvas')!.getAttribute('aria-label')).toBe('معاينة الفيديو');
  });
});
