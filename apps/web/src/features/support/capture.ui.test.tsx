import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { CaptureCancelled, captureScreen as realCapture, isCaptureCancel, markGuideSeen, needsGuide, withDisplayStream, type RunState } from './screenshot';
import { AttachGuide } from './AttachGuide';
import { usePictureDraft, type Draft } from './Preview';

const captureMock = vi.hoisted(() => vi.fn());
// Only the hook sees the mock; the direct tests below call the real function through `realCapture`.
vi.mock('./screenshot', async (orig) => {
  const real = await orig<typeof import('./screenshot')>();
  return { ...real, realCaptureScreen: real.captureScreen, captureScreen: captureMock };
});

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  captureMock.mockReset();
});

const fakeStream = () => {
  const stop = vi.fn();
  return { stop, stream: { getTracks: () => [{ stop }, { stop }] } as unknown as MediaStream };
};
const fresh = (): RunState => ({ abandoned: false, gotStream: false });
const denial = () => Object.assign(new Error('denied'), { name: 'NotAllowedError' });

describe('withDisplayStream stops every track in every path', () => {
  it('after a good capture', async () => {
    const { stop, stream } = fakeStream();
    await expect(withDisplayStream(() => Promise.resolve(stream), fresh(), () => Promise.resolve('frame'))).resolves.toBe('frame');
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('when grabbing the frame fails', async () => {
    const { stop, stream } = fakeStream();
    await expect(withDisplayStream(() => Promise.resolve(stream), fresh(), () => Promise.reject(new Error('no_frame')))).rejects.toThrow('no_frame');
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('when the stream arrives after the dentist gave up waiting, it is switched off and never used', async () => {
    const { stop, stream } = fakeStream();
    const use = vi.fn();
    const state: RunState = { abandoned: true, gotStream: false };
    await expect(withDisplayStream(() => Promise.resolve(stream), state, use)).rejects.toBeInstanceOf(CaptureCancelled);
    expect(use).not.toHaveBeenCalled();
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('declining in the browser rejects as a cancel and opens nothing', async () => {
    const denied = denial();
    await expect(withDisplayStream(() => Promise.reject(denied), fresh(), vi.fn())).rejects.toBe(denied);
    expect(isCaptureCancel(denied)).toBe(true);
    expect(isCaptureCancel(Object.assign(new Error('x'), { name: 'AbortError' }))).toBe(true);
    expect(isCaptureCancel(new CaptureCancelled())).toBe(true);
    expect(isCaptureCancel(new Error('no_frame'))).toBe(false);
  });
});

describe('captureScreen asks the browser for this tab only', () => {
  it('passes the current-tab options and rejects with the browser cancel', async () => {
    const getDisplayMedia = vi.fn(() => Promise.reject(denial()));
    Object.defineProperty(navigator, 'mediaDevices', { value: { getDisplayMedia }, configurable: true });
    const real = (await import('./screenshot')) as unknown as { realCaptureScreen: typeof realCapture };
    await expect(real.realCaptureScreen()).rejects.toMatchObject({ name: 'NotAllowedError' });
    expect(getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false, preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude' }));
  });
});

function DraftProbe({ onDraft }: { onDraft: (d: Draft | null) => void }) {
  const { draft, capture } = usePictureDraft();
  useEffect(() => {
    onDraft(draft);
  }, [draft, onDraft]);
  useEffect(() => {
    void capture();
  }, [capture]);
  return null;
}

describe('usePictureDraft capture', () => {
  async function runWith(error: unknown) {
    captureMock.mockRejectedValue(error);
    const seen: Array<Draft | null> = [];
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<DraftProbe onDraft={(d) => seen.push(d)} />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    return seen;
  }

  it('a cancel leaves no draft and no error', async () => {
    const seen = await runWith(denial());
    expect(seen.some((d) => d?.kind === 'error')).toBe(false);
    expect(seen.at(-1)).toBeNull();
  });

  it('a real failure shows the capture error', async () => {
    const seen = await runWith(new Error('no_frame'));
    expect(seen.at(-1)).toEqual({ kind: 'error', source: 'capture', reason: 'capture' });
  });
});

describe('the screenshot guide (phones and tablets)', () => {
  it('shows on the first Attach only, then is remembered; computers never need it', () => {
    expect(needsGuide(true)).toBe(false);
    expect(needsGuide(false)).toBe(true);
    markGuideSeen();
    expect(needsGuide(false)).toBe(false);
  });

  it('explains the steps, has the privacy reminder and an Attach button; the device hint comes first', () => {
    const onAttach = vi.fn();
    const onLater = vi.fn();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<AttachGuide onAttach={onAttach} onLater={onLater} />));
    const text = host.textContent ?? '';
    expect(text).toContain('Show us the problem');
    expect(text).toContain('Take a screenshot with your device buttons');
    expect(text).toContain('Tap Attach and choose it');
    expect(text).toContain('Make sure no patient names or photos are visible.');
    // jsdom is not an iPhone, so the Android hint leads
    expect(text.indexOf('Android')).toBeLessThan(text.indexOf('iPhone'));
    const buttons = Array.from(host.querySelectorAll('button'));
    act(() => buttons.find((b) => /Attach a picture/.test(b.textContent ?? ''))!.click());
    act(() => buttons.find((b) => /Not now/.test(b.textContent ?? ''))!.click());
    expect(onAttach).toHaveBeenCalledTimes(1);
    expect(onLater).toHaveBeenCalledTimes(1);
  });
});
