import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { MAX_HELLO_SECONDS } from '@/features/export/video/hello';
import type { VideoHelloRow } from '@/storage/db';
import { HelloError } from '../hello/capture';
import { HelloPanel, type HelloDeps } from './HelloPanel';

/**
 * "Your own hello" as the dentist meets it, with the camera and the file reading replaced: nothing to record with, so every answer of the browser is made up here. What is
 * under test is what the dentist sees and what is kept, and that no request leaves the device.
 */

let root: Root | null = null;
let host: HTMLElement | null = null;
const q = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = (ms = 20) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const click = async (el: HTMLElement | null) => {
  expect(el, 'element to click').not.toBeNull();
  await act(async () => el!.click());
  await settle();
};
const setRange = async (el: HTMLElement, v: number) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

interface Cap {
  stop: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
  finish: (c: { seconds: number; hasAudio?: boolean }) => void;
  fail: (e: unknown) => void;
}
let cap: Cap;
let deps: HelloDeps;
let startMock: ReturnType<typeof vi.fn>;
let infoMock: ReturnType<typeof vi.fn>;
let fetchSpy: ReturnType<typeof vi.spyOn>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:hello', revokeObjectURL: () => undefined }));
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('the hello must not touch the network');
  });
  let resolve!: (v: unknown) => void;
  let reject!: (e: unknown) => void;
  const result = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  cap = {
    stop: vi.fn(),
    cancel: vi.fn(() => reject(new HelloError('failed'))),
    finish: (c) => resolve({ blob: new Blob(['clip']), seconds: c.seconds, mime: 'video/webm', hasAudio: c.hasAudio ?? true }),
    fail: reject,
  };
  startMock = vi.fn(async (_d: unknown, onTick?: (s: number) => void) => {
    onTick?.(3.4);
    return { stream: {} as MediaStream, stop: cap.stop, cancel: cap.cancel, result };
  });
  infoMock = vi.fn(async (_b: Blob, known?: number) => ({ duration: known ?? 23, w: 720, h: 1280 }));
  deps = { startCapture: startMock as never, readClipInfo: infoMock as never };
});
afterEach(async () => {
  fetchSpy.mockRestore();
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.unstubAllGlobals();
});

async function render(hello: VideoHelloRow | null = null) {
  const onKeep = vi.fn(async (_r: VideoHelloRow) => true);
  const onRemove = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<HelloPanel caseId="c1" hello={hello} onKeep={onKeep} onRemove={onRemove} deps={deps} />));
  await settle();
  return { onKeep, onRemove };
}

describe('your own hello', () => {
  it('starts with two ways: record with the camera, or pick a clip from the device', async () => {
    await render();
    expect(q('hello-record')).not.toBeNull();
    expect(q('hello-pick')).not.toBeNull();
    expect((q('hello-file') as HTMLInputElement).accept).toBe('video/*');
  });

  it('records, shows the clock, stops, and shows the clip to look at with what the video will use', async () => {
    await render();
    await click(q('hello-record'));
    expect(q('hello-recording')).not.toBeNull();
    expect(q('hello-timer')!.textContent).toBe('Recording: 3 s of 10');
    await click(q('hello-stop'));
    expect(cap.stop).toHaveBeenCalled();
    await act(async () => cap.finish({ seconds: 8.2 }));
    await settle();
    expect(q('hello-review')).not.toBeNull();
    expect(q('hello-uses')!.textContent).toBe('The video uses 0 s to 8.2 s (8.2 s).');
    expect(q('hello-toolong')).toBeNull();
  });

  it('a permission refused is said calmly, with the other way ready: nothing breaks', async () => {
    startMock.mockRejectedValueOnce(new HelloError('denied'));
    await render();
    await click(q('hello-record'));
    const err = q('hello-error')!;
    expect(err.getAttribute('data-code')).toBe('denied');
    expect(err.textContent).toContain('not allowed');
    expect(err.textContent).toContain('pick a clip from this device');
    expect(q('hello-pick')).not.toBeNull();
    expect(err.getAttribute('role')).toBe('alert');
  });

  it('no camera on the device: the way to pick a clip is the only way offered', async () => {
    startMock.mockRejectedValueOnce(new HelloError('no_device'));
    await render();
    await click(q('hello-record'));
    const err = q('hello-error')!;
    expect(err.getAttribute('data-code')).toBe('no_device');
    expect(err.textContent).toContain('No camera was found');
    expect(err.querySelector('[data-testid="hello-pick"]')).not.toBeNull();
    expect(err.textContent).not.toContain('Record your hello');
  });

  it('a clip that is too long is cut to ten seconds: the dentist chooses where it starts, and what is kept is at most ten seconds', async () => {
    const { onKeep } = await render();
    const file = new File(['v'], 'hello.mp4', { type: 'video/mp4' });
    const input = q('hello-file') as HTMLInputElement;
    await act(async () => {
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    expect(infoMock).toHaveBeenCalled();
    expect(q('hello-toolong')!.textContent).toBe('This clip is 23 s long. The video uses at most 10 s, so choose where it starts.');
    expect(q('hello-uses')!.textContent).toBe(`The video uses 0 s to ${MAX_HELLO_SECONDS} s (${MAX_HELLO_SECONDS} s).`);
    await setRange(q('hello-start')!, 6);
    expect(q('hello-uses')!.textContent).toBe('The video uses 6 s to 16 s (10 s).');
    // moving the end back shortens it
    await setRange(q('hello-end')!, 9);
    expect(q('hello-uses')!.textContent).toBe('The video uses 6 s to 9 s (3 s).');
    await click(q('hello-use'));
    expect(onKeep).toHaveBeenCalledTimes(1);
    const row = onKeep.mock.calls[0]![0];
    expect(row.caseId).toBe('c1');
    expect(row.start).toBeCloseTo(6, 5);
    expect(row.end).toBeCloseTo(9, 5);
    expect(row.end - row.start).toBeLessThanOrEqual(MAX_HELLO_SECONDS);
    expect(row.duration).toBe(23);
    expect(row.hasAudio).toBe(true);
    expect(row.blob).toBe(file);
  });

  it('a file that is not a video is said plainly and nothing is kept', async () => {
    infoMock.mockResolvedValueOnce(null);
    const { onKeep } = await render();
    const input = q('hello-file') as HTMLInputElement;
    await act(async () => {
      Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.txt', { type: 'text/plain' })], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    expect(q('hello-error')!.getAttribute('data-code')).toBe('bad_clip');
    expect(onKeep).not.toHaveBeenCalled();
  });

  it('cancelling a recording goes back to the start without an error', async () => {
    await render();
    await click(q('hello-record'));
    await click(q('hello-cancel'));
    await settle();
    expect(cap.cancel).toHaveBeenCalled();
    expect(q('hello-error')).toBeNull();
    expect(q('hello-record')).not.toBeNull();
  });

  it('a hello that is kept shows its length and can be changed or removed', async () => {
    const row: VideoHelloRow = { caseId: 'c1', blob: new Blob(['x']), duration: 12, start: 2, end: 9, hasAudio: true, w: 720, h: 1280, at: 1 };
    await render(row);
    expect(q('hello-attached')!.textContent).toContain('Your hello is at the start of the video (7 s).');
    expect(q('hello-attached')!.textContent).toContain('the music goes quiet while you speak');
    await click(q('hello-edit'));
    expect(q('hello-uses')!.textContent).toBe('The video uses 2 s to 9 s (7 s).');
  });

  it('removing it tells the studio', async () => {
    const row: VideoHelloRow = { caseId: 'c1', blob: new Blob(['x']), duration: 6, start: 0, end: 6, hasAudio: false, w: 720, h: 1280, at: 1 };
    const { onRemove } = await render(row);
    expect(q('hello-attached')!.textContent).toContain('no sound');
    await click(q('hello-remove'));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('reads in Arabic as well', async () => {
    await i18n.changeLanguage('ar');
    await render();
    expect(q('hello-record')!.textContent).toBe('سجّل تحيتك');
    await i18n.changeLanguage('en');
  });

  it('makes no network request at any step', async () => {
    await render();
    await click(q('hello-record'));
    await click(q('hello-stop'));
    await act(async () => cap.finish({ seconds: 5 }));
    await settle();
    await click(q('hello-use'));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
