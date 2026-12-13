import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ probe: vi.fn(), safe: vi.fn(() => false), reload: vi.fn() }));
vi.mock('./probe', async (orig) => ({ ...(await orig<typeof import('./probe')>()), probeDevice: h.probe }));
vi.mock('@/app/appUpdate', () => ({ isSafeToAutoUpdate: h.safe, pageActions: { reload: h.reload } }));
vi.mock('@/ui/overlays', () => ({ toast: vi.fn() }));
vi.mock('@/features/sync/caseEvents', () => ({ trackPhotoHealth: vi.fn() }));

import { CHECK_EVERY_MS, FIRST_CHECK_MS, IMAGE_ERROR_DEBOUNCE_MS, IMAGE_ERROR_GAP_MS, STUCK_EVERY_MS, VISIBLE_GAP_MS, startPhotoHealth, stopPhotoHealth } from './start';
import { RECHECK_DELAY_MS, resetPhotoHealth, usePhotoHealth } from './store';

let visibility: 'visible' | 'hidden' = 'visible';
const setVisibility = (v: 'visible' | 'hidden') => {
  visibility = v;
  document.dispatchEvent(new Event('visibilitychange'));
};
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const calls = () => h.probe.mock.calls.length;
const addImage = (attrs: Record<string, string> = { 'data-patient-photo': '' }) => {
  const img = document.createElement('img');
  for (const [k, v] of Object.entries(attrs)) img.setAttribute(k, v);
  document.body.appendChild(img);
  return img;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-08T12:00:00Z'));
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  h.probe.mockReset().mockResolvedValue('ok');
  h.safe.mockReset().mockReturnValue(false);
  h.reload.mockReset();
  resetPhotoHealth();
});
afterEach(() => {
  stopPhotoHealth();
  Reflect.deleteProperty(document, 'visibilityState');
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('when the pictures are looked at', () => {
  it('shortly after the app starts, once', async () => {
    startPhotoHealth();
    await advance(FIRST_CHECK_MS - 100);
    expect(calls()).toBe(0);
    await advance(200);
    expect(calls()).toBe(1);
    expect(usePhotoHealth.getState().state).toBe('ok');
  });

  it('the calm start: the first check also waits for the first Drive pass (its other triggers are unchanged)', async () => {
    let release!: () => void;
    startPhotoHealth({ after: new Promise<void>((r) => (release = r)) });
    await advance(FIRST_CHECK_MS + 5_000);
    expect(calls()).toBe(0);
    release();
    await advance(10);
    expect(calls()).toBe(1);
  });

  it('the calm start: a check that was waiting does nothing once the health watch is stopped', async () => {
    let release!: () => void;
    startPhotoHealth({ after: new Promise<void>((r) => (release = r)) });
    await advance(FIRST_CHECK_MS + 100);
    stopPhotoHealth();
    release();
    await advance(10);
    expect(calls()).toBe(0);
  });

  it('starting twice does not double anything', async () => {
    startPhotoHealth();
    startPhotoHealth();
    await advance(FIRST_CHECK_MS + 100);
    expect(calls()).toBe(1);
  });

  it('when the app comes back to the front, but at most once a minute', async () => {
    startPhotoHealth();
    await advance(FIRST_CHECK_MS + 100);
    h.probe.mockClear();
    setVisibility('hidden');
    await advance(10_000);
    setVisibility('visible');
    await advance(10);
    expect(calls()).toBe(0); // too soon after the last time
    setVisibility('hidden');
    await advance(VISIBLE_GAP_MS);
    setVisibility('visible');
    await advance(10);
    expect(calls()).toBe(1);
  });

  it('not when the app goes to the background', async () => {
    startPhotoHealth();
    await advance(FIRST_CHECK_MS + 100);
    h.probe.mockClear();
    await advance(VISIBLE_GAP_MS * 2);
    setVisibility('hidden');
    await advance(10);
    expect(calls()).toBe(0);
  });

  it('every 5 minutes while the app is in front, and not while it is hidden', async () => {
    startPhotoHealth();
    await advance(FIRST_CHECK_MS + 100);
    h.probe.mockClear();
    await advance(CHECK_EVERY_MS + STUCK_EVERY_MS);
    expect(calls()).toBe(1);
    h.probe.mockClear();
    visibility = 'hidden';
    await advance(CHECK_EVERY_MS * 2);
    expect(calls()).toBe(0);
  });

  it('every 30 seconds while stuck, and every time the app comes back to the front', async () => {
    h.probe.mockResolvedValue('stuck');
    startPhotoHealth();
    await advance(FIRST_CHECK_MS + RECHECK_DELAY_MS + 200);
    expect(usePhotoHealth.getState().state).toBe('stuck');
    h.probe.mockClear();
    await advance(STUCK_EVERY_MS * 2 + 100);
    expect(calls()).toBe(2);
    setVisibility('hidden');
    h.probe.mockClear();
    setVisibility('visible');
    await advance(10);
    expect(calls()).toBe(1);
  });

  it('and the banner state clears by itself when a later check passes', async () => {
    h.probe.mockResolvedValue('stuck');
    startPhotoHealth();
    await advance(FIRST_CHECK_MS + RECHECK_DELAY_MS + 200);
    expect(usePhotoHealth.getState().state).toBe('stuck');
    h.probe.mockResolvedValue('ok');
    await advance(STUCK_EVERY_MS + 100);
    expect(usePhotoHealth.getState().state).toBe('ok');
  });

  it('stopping removes everything: no more checks, state back to unknown', async () => {
    startPhotoHealth();
    await advance(FIRST_CHECK_MS + 100);
    stopPhotoHealth();
    h.probe.mockClear();
    await advance(CHECK_EVERY_MS * 3);
    addImage().dispatchEvent(new Event('error'));
    setVisibility('hidden');
    setVisibility('visible');
    await advance(IMAGE_ERROR_GAP_MS * 2);
    expect(calls()).toBe(0);
    expect(usePhotoHealth.getState().state).toBe('unknown');
  });
});

describe('a patient picture that fails to load', () => {
  beforeEach(async () => {
    startPhotoHealth();
    await advance(FIRST_CHECK_MS + 100);
    h.probe.mockClear();
  });

  it('asks for a check at once (after a short pause)', async () => {
    addImage().dispatchEvent(new Event('error'));
    await advance(IMAGE_ERROR_DEBOUNCE_MS - 50);
    expect(calls()).toBe(0);
    await advance(100);
    expect(calls()).toBe(1);
  });

  it('a whole screen of broken pictures asks for one check', async () => {
    const imgs = Array.from({ length: 12 }, () => addImage());
    imgs.forEach((i) => i.dispatchEvent(new Event('error')));
    await advance(IMAGE_ERROR_DEBOUNCE_MS + 100);
    expect(calls()).toBe(1);
  });

  it('checks caused by broken pictures are spaced out, so a screen that keeps failing does not run a check every second', async () => {
    const img = addImage();
    img.dispatchEvent(new Event('error'));
    await advance(IMAGE_ERROR_DEBOUNCE_MS + 100);
    expect(calls()).toBe(1);
    img.dispatchEvent(new Event('error'));
    await advance(IMAGE_ERROR_DEBOUNCE_MS + 100);
    expect(calls()).toBe(1);
    await advance(IMAGE_ERROR_GAP_MS);
    expect(calls()).toBe(2);
  });

  it('also for a picture drawn as an SVG image', async () => {
    const svgImage = document.createElementNS('http://www.w3.org/2000/svg', 'image');
    svgImage.setAttribute('data-patient-photo', '');
    document.body.appendChild(svgImage);
    svgImage.dispatchEvent(new Event('error'));
    await advance(IMAGE_ERROR_DEBOUNCE_MS + 100);
    expect(calls()).toBe(1);
  });

  it('ignores pictures that are not a patient picture (a logo, an avatar)', async () => {
    addImage({}).dispatchEvent(new Event('error'));
    await advance(IMAGE_ERROR_DEBOUNCE_MS + 100);
    expect(calls()).toBe(0);
  });
});
