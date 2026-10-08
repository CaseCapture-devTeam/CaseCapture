import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { useLightbox } from '@/ui/Lightbox';
import type { SharedPhoto } from '../store';
import { useSharedLightbox } from './photos';

const photo = (id: string): SharedPhoto => ({ id, blobId: `b-${id}`, w: 10, h: 10, category: 'steps', thumb: `data:image/jpeg;base64,THUMB${id}` }) as SharedPhoto;
const PHOTOS = [photo('a'), photo('b')];

let root: Root | null = null;
let host: HTMLElement | null = null;
/** Mounts a component that only runs the hook; `result.current` is the function it returned. */
function renderHook<T>(use: () => T): { result: { current: T } } {
  const result = {} as { current: T };
  function Probe() {
    result.current = use();
    return null;
  }
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<Probe />));
  return { result };
}
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  let n = 0;
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => `blob:fake-${++n}`, revokeObjectURL: () => undefined }));
  useLightbox.setState({ items: [], index: -1 });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  useLightbox.setState({ items: [], index: -1 });
  vi.unstubAllGlobals();
});

describe('the shared-case lightbox', () => {
  it('a full picture that cannot be shown goes back to the preview with the failed caption (never a broken icon) and is fetched again when the dentist comes back to it', async () => {
    const fetchFull = vi.fn(async (_p: SharedPhoto) => new Blob(['x'], { type: 'image/jpeg' }));
    const { result } = renderHook(() => useSharedLightbox(fetchFull, (p) => `Photo ${p.id}`));
    act(() => result.current(PHOTOS, 0));
    await flush();
    const shown = useLightbox.getState().items[0]!;
    expect(shown.src).toBe('blob:fake-1');
    expect(shown.onError).toBeTypeOf('function');

    // The <img> fires its error event.
    act(() => shown.onError!());
    const failed = useLightbox.getState().items[0]!;
    expect(failed.src).toBe(PHOTOS[0]!.thumb);
    expect(failed.caption).toMatch(/could not be loaded/);
    expect(failed.onError).toBeUndefined();

    // Another error for the same picture changes nothing; moving away and back tries again.
    act(() => shown.onError!());
    expect(fetchFull).toHaveBeenCalledTimes(1);
    act(() => useLightbox.getState().go(1));
    await flush();
    act(() => useLightbox.getState().go(-1));
    await flush();
    expect(fetchFull.mock.calls.filter(([p]) => p.id === 'a')).toHaveLength(2);
    expect(useLightbox.getState().items[0]!.src).toBe('blob:fake-3');
  });

  it('says the device cannot open pictures when that is why the full picture is missing', async () => {
    const fetchFull = vi.fn(async (_p: SharedPhoto): Promise<Blob> => {
      throw new PicturesUnreadableError(['a']);
    });
    const { result } = renderHook(() => useSharedLightbox(fetchFull, (p) => `Photo ${p.id}`));
    act(() => result.current(PHOTOS, 0));
    await flush();
    const item = useLightbox.getState().items[0]!;
    expect(item.src).toBe(PHOTOS[0]!.thumb);
    expect(item.caption).toMatch(/cannot open pictures right now/);
  });
});
