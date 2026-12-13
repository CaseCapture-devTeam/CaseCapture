// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { FaceCheck, evidenceOf, isSideways, type FaceDeps } from './faceDetect';
import type { RawFace } from './vision';

const blob = {} as Blob;
const front: RawFace = { score: 0.95, x: 0.3, y: 0.2, w: 0.4, h: 0.5, eyes: [{ x: 0.38, y: 0.35 }, { x: 0.58, y: 0.35 }], nose: { x: 0.48, y: 0.5 } };
const profile: RawFace = { score: 0.8, x: 0.3, y: 0.2, w: 0.4, h: 0.5, eyes: [{ x: 0.55, y: 0.35 }, { x: 0.6, y: 0.35 }], nose: { x: 0.69, y: 0.5 } };
const canvas = { src: {} as never, w: 100, h: 100 };

const deps = (over: Partial<FaceDeps> = {}): FaceDeps => ({
  native: () => null,
  openVision: async () => ({ detect: () => [front] }),
  canvasOf: async () => canvas,
  loadMs: 200,
  lookMs: 200,
  ...over,
});

describe('reading a face', () => {
  it('a face with both eyes apart is a front view; one eye, close eyes or a nose off to the side is a side view', () => {
    expect(isSideways(front)).toBe(false);
    expect(isSideways(profile)).toBe(true);
    expect(isSideways({ ...front, eyes: [front.eyes[0]!] })).toBe(true);
    expect(isSideways({ ...front, nose: { x: 0.7, y: 0.5 } })).toBe(true);
  });

  it('the best face counts: by score and size; none means "a working detector saw no face"', () => {
    const small: RawFace = { ...front, w: 0.1, h: 0.1, score: 0.99 };
    expect(evidenceOf([small, front])).toMatchObject({ found: true, sideways: false });
    expect(evidenceOf([])).toEqual({ found: false, score: 0, areaFrac: 0, sideways: false });
    expect(evidenceOf([{ ...front, score: 0.3 }]).found).toBe(false);
    expect(evidenceOf([front]).areaFrac).toBeCloseTo(0.2);
  });
});

describe('the face check', () => {
  it('uses MediaPipe\'s BlazeFace when the browser has no FaceDetector of its own', async () => {
    const open = vi.fn(async () => ({ detect: () => [front] }));
    const c = new FaceCheck(deps({ openVision: open }));
    expect(await c.check(blob)).toMatchObject({ found: true });
    await c.check(blob);
    expect(open).toHaveBeenCalledTimes(1); // the engine is opened once
  });

  it('uses the browser\'s own FaceDetector first, with its landmarks', async () => {
    const detect = vi.fn(async () => [{ boundingBox: { x: 30, y: 20, width: 40, height: 50 }, landmarks: [{ type: 'eye', locations: [{ x: 38, y: 35 }] }, { type: 'eye', locations: [{ x: 58, y: 35 }] }, { type: 'nose', locations: [{ x: 48, y: 50 }] }] }]);
    const open = vi.fn();
    const c = new FaceCheck(deps({ native: () => ({ detect }), openVision: open as never }));
    const e = await c.check(blob);
    expect(e).toMatchObject({ found: true, sideways: false });
    expect(open).not.toHaveBeenCalled();
  });

  it('falls back to MediaPipe when the browser\'s own detector exists but cannot work (NotSupported)', async () => {
    const detect = vi.fn(async () => {
      throw new Error('NotSupportedError');
    });
    const open = vi.fn(async () => ({ detect: () => [front] }));
    const c = new FaceCheck(deps({ native: () => ({ detect }), openVision: open }));
    expect(await c.check(blob)).toMatchObject({ found: true });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('tries the picture mirrored when the first look finds no face, and finds a side view that way', async () => {
    let calls = 0;
    const c = new FaceCheck(deps({ openVision: async () => ({ detect: () => (++calls === 1 ? [] : [profile]) }) }));
    expect(await c.check(blob)).toMatchObject({ found: true, sideways: true });
    expect(calls).toBe(2);
  });

  it('answers "no face" (not null) when a working engine sees none, and null when nothing could run', async () => {
    expect(await new FaceCheck(deps({ openVision: async () => ({ detect: () => [] }) })).check(blob)).toMatchObject({ found: false });
    expect(await new FaceCheck(deps({ openVision: async () => Promise.reject(new Error('blocked')) })).check(blob)).toBeNull();
    expect(await new FaceCheck(deps({ canvasOf: async () => null })).check(blob)).toBeNull();
  });

  it('a slow download gives up (null: the colour rules are used) and is not retried for every photo', async () => {
    const open = vi.fn(() => new Promise<never>(() => undefined));
    const c = new FaceCheck(deps({ openVision: open, loadMs: 20 }));
    expect(await c.check(blob)).toBeNull();
    expect(await c.check(blob)).toBeNull();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('an engine that finishes loading late is used by the next photo (and the photos of the next 30 seconds do not wait for it)', async () => {
    let finish: (e: { detect: () => RawFace[] }) => void = () => undefined;
    const open = vi.fn(() => new Promise<{ detect: () => RawFace[] }>((res) => (finish = res)));
    const c = new FaceCheck(deps({ openVision: open as never, loadMs: 20 }));
    expect(await c.check(blob)).toBeNull(); // not ready in time: the colour rules decide
    finish({ detect: () => [front] });
    await new Promise((r) => setTimeout(r, 5));
    expect(await c.check(blob)).toMatchObject({ found: true });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('warm() starts the load before the first photo', async () => {
    const open = vi.fn(async () => ({ detect: () => [front] }));
    const c = new FaceCheck(deps({ openVision: open }));
    c.warm();
    expect(open).toHaveBeenCalledTimes(1);
    expect(await c.check(blob)).toMatchObject({ found: true });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('a look that hangs gives up too', async () => {
    const c = new FaceCheck(deps({ openVision: async () => ({ detect: () => new Promise<never>(() => undefined) as never }), lookMs: 20 }));
    expect(await c.check(blob)).toBeNull();
  });

  it('never throws, and looks one at a time', async () => {
    let running = 0;
    let max = 0;
    const c = new FaceCheck(
      deps({
        openVision: async () => ({
          detect: () => {
            running++;
            max = Math.max(max, running);
            running--;
            return [front];
          },
        }),
      }),
    );
    await Promise.all([c.check(blob), c.check(blob), c.check(blob)]);
    expect(max).toBe(1);
  });
});
