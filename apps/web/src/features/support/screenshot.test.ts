import { describe, expect, it } from 'vitest';
import { supportContextSchema } from '@casecapture/shared';
import { buildContextMeta, canCaptureScreen, clipToAncestors, fitSize, frameMatchesView, nextQuality, shouldMask, stripIds, toMaskRects } from './screenshot';

describe('shouldMask', () => {
  it('masks a capture while the privacy switch is on, never an attached picture', () => {
    expect(shouldMask('capture', true)).toBe(true);
    expect(shouldMask('capture', false)).toBe(false);
    expect(shouldMask('attached', true)).toBe(false);
    expect(shouldMask('attached', false)).toBe(false);
  });
});

describe('fitSize', () => {
  it('shrinks the longer side to 1600 and keeps the shape; never enlarges', () => {
    expect(fitSize(3200, 1600)).toEqual({ width: 1600, height: 800 });
    expect(fitSize(1000, 4000)).toEqual({ width: 400, height: 1600 });
    expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitSize(0, 0)).toEqual({ width: 1, height: 1 });
    expect(fitSize(2000, 1000, 500)).toEqual({ width: 500, height: 250 });
  });
});

describe('nextQuality', () => {
  it('lowers in steps of 0.1 and gives up below 0.4', () => {
    expect(nextQuality(0.8)).toBe(0.7);
    expect(nextQuality(0.5)).toBe(0.4);
    expect(nextQuality(0.4)).toBeNull();
  });
});

describe('stripIds', () => {
  it('keeps plain words and replaces everything that could identify something', () => {
    expect(stripIds('/')).toBe('/');
    expect(stripIds('/cases')).toBe('/cases');
    expect(stripIds('/cases/3f2a9c1e-1111-2222-3333-444455556666/photos')).toBe('/cases/item/photos');
    expect(stripIds('/cases/ahmed_hassan123/patient')).toBe('/cases/item/patient');
    expect(stripIds('/settings/profile?name=Ahmed#top')).toBe('/settings/profile');
    expect(stripIds('/' + 'a'.repeat(60))).toBe('/item');
    expect(stripIds('/' + Array.from({ length: 30 }, () => 'cases').join('/'))).toMatch(/^\/[A-Za-z/-]{1,80}$/);
  });
});

describe('buildContextMeta', () => {
  const env = { appVersion: '2.0.0', lang: 'ar' as const, theme: 'dark' as const, viewport: { width: 390.4, height: 844 }, online: true, plan: 'trial' };

  it('builds only what the server accepts, with no ids in the path', () => {
    const meta = buildContextMeta({ pathname: '/cases/3f2a9c1e-1111-2222-3333-444455556666/patient' }, env);
    expect(meta).toEqual({ path: '/cases/item/patient', appVersion: '2.0.0', lang: 'ar', theme: 'dark', viewport: '390x844', online: true, plan: 'trial' });
    expect(supportContextSchema.safeParse(meta).success).toBe(true);
  });

  it('falls back to safe values for odd input', () => {
    const meta = buildContextMeta({ pathname: '/x' }, { ...env, appVersion: 'weird version!', plan: 'Free plan (ar)', lang: 'fr' as never });
    expect(meta.appVersion).toBe('0.0.0');
    expect(meta.plan).toBe('unknown');
    expect(meta.lang).toBe('en');
    expect(supportContextSchema.safeParse(meta).success).toBe(true);
  });
});

describe('toMaskRects', () => {
  const view = { width: 400, height: 800 };
  it('scales to the picture, clips to the screen and drops empty or off-screen boxes', () => {
    expect(toMaskRects([{ x: 10, y: 20, width: 100, height: 50 }], view, { width: 800, height: 1600 })).toEqual([{ x: 20, y: 40, width: 200, height: 100 }]);
    expect(toMaskRects([{ x: -20, y: 780, width: 100, height: 100 }], view, { width: 400, height: 800 })).toEqual([{ x: 0, y: 780, width: 80, height: 20 }]);
    expect(
      toMaskRects(
        [
          { x: 500, y: 0, width: 50, height: 50 },
          { x: 0, y: 0, width: 0, height: 40 },
        ],
        view,
        { width: 400, height: 800 },
      ),
    ).toEqual([]);
  });

  it('scales each direction on its own (the picture is not always exactly the window times one number)', () => {
    expect(toMaskRects([{ x: 100, y: 100, width: 100, height: 100 }], { width: 1000, height: 500 }, { width: 2000, height: 750 })).toEqual([
      { x: 200, y: 150, width: 200, height: 150 },
    ]);
  });
});

describe('clipToAncestors', () => {
  const view = { width: 1000, height: 800 };
  it('keeps only the part inside the screen and inside every scrolling ancestor', () => {
    const photo = { x: 100, y: 50, width: 200, height: 400 };
    expect(clipToAncestors(photo, view, [])).toEqual(photo);
    // an inner scroller that ends at y = 200 cuts the photo
    expect(clipToAncestors(photo, view, [{ x: 0, y: 100, width: 1000, height: 100 }])).toEqual({ x: 100, y: 100, width: 200, height: 100 });
    // two nested clips: the overlap of all
    expect(
      clipToAncestors(photo, view, [
        { x: 0, y: 0, width: 150, height: 800 },
        { x: 120, y: 0, width: 500, height: 800 },
      ]),
    ).toEqual({ x: 120, y: 50, width: 30, height: 400 });
  });

  it('drops a box scrolled out of its container or off the screen', () => {
    expect(clipToAncestors({ x: 0, y: 300, width: 50, height: 50 }, view, [{ x: 0, y: 0, width: 500, height: 200 }])).toBeNull();
    expect(clipToAncestors({ x: 0, y: 900, width: 50, height: 50 }, view, [])).toBeNull();
  });
});

describe('frameMatchesView', () => {
  it('accepts the same shape at any density and rejects another window or screen', () => {
    expect(frameMatchesView({ width: 2880, height: 1620 }, { width: 1440, height: 810 })).toBe(true);
    expect(frameMatchesView({ width: 1920, height: 1080 }, { width: 1440, height: 810 })).toBe(true);
    expect(frameMatchesView({ width: 1920, height: 1080 }, { width: 1440, height: 900 })).toBe(false);
    expect(frameMatchesView({ width: 0, height: 0 }, { width: 1440, height: 900 })).toBe(false);
  });
});

describe('withTimeout', () => {
  it('rejects when the work takes too long, and passes results through otherwise', async () => {
    const { withTimeout } = await import('./screenshot');
    await expect(withTimeout(new Promise(() => undefined), 20)).rejects.toThrow('capture_timeout');
    await expect(withTimeout(Promise.resolve(7), 50)).resolves.toBe(7);
  });
});

describe('canCaptureScreen', () => {
  const api = { getDisplayMedia: () => Promise.resolve() };
  it('is true only with the capture API and a mouse-like pointer', () => {
    expect(canCaptureScreen(api, false)).toBe(true);
    expect(canCaptureScreen(api, true)).toBe(false);
    expect(canCaptureScreen({}, false)).toBe(false);
    expect(canCaptureScreen(undefined, false)).toBe(false);
  });
});
