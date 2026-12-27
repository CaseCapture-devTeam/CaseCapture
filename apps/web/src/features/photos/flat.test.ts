import { afterEach, describe, expect, it, vi } from 'vitest';
import { BLANK_PICTURE, BlankPictureError, isBlankPictureError, looksFlat, pixelsLookFlat, resetPixelTruth } from './flat';

/** RGBA data of `n` pixels, all of one colour. */
const flat = (n: number, rgba: [number, number, number, number]) => Uint8ClampedArray.from({ length: n * 4 }, (_, i) => rgba[i % 4]!);

afterEach(() => {
  resetPixelTruth();
  vi.unstubAllGlobals();
});

describe('pixelsLookFlat: a picture of one colour all over', () => {
  it('pure white (the background left when nothing was drawn) is flat', () => {
    expect(pixelsLookFlat(flat(576, [255, 255, 255, 255]))).toBe(true);
  });

  it('a transparent canvas (nothing at all drawn) is flat', () => {
    expect(pixelsLookFlat(flat(576, [0, 0, 0, 0]))).toBe(true);
  });

  it('JPEG noise of a few steps on a flat picture is still flat', () => {
    const d = flat(576, [250, 250, 250, 255]);
    for (let i = 0; i < d.length; i += 4) d[i] = 250 - (i % 3);
    expect(pixelsLookFlat(d)).toBe(true);
  });

  it('a real picture (one spot clearly different) is not flat', () => {
    const d = flat(576, [255, 255, 255, 255]);
    d[4 * 300] = 120;
    expect(pixelsLookFlat(d)).toBe(false);
  });

  it('too little data is not judged', () => {
    expect(pixelsLookFlat(new Uint8ClampedArray([255, 255, 255, 255]))).toBe(false);
  });
});

describe('isBlankPictureError: the refusal is recognised on both sides of the worker', () => {
  it('the error itself, its message after crossing from the worker, and the bare text', () => {
    expect(isBlankPictureError(new BlankPictureError())).toBe(true);
    expect(isBlankPictureError(new Error(BLANK_PICTURE))).toBe(true);
    expect(isBlankPictureError(BLANK_PICTURE)).toBe(true);
  });

  it('any other failure is not it', () => {
    expect(isBlankPictureError(new Error('Cannot decode image'))).toBe(false);
    expect(isBlankPictureError(undefined)).toBe(false);
  });
});

/** A canvas whose readback gives `data` (and gives the two test colours back truthfully unless `lying`). */
function stubCanvas(data: Uint8ClampedArray, lying = false) {
  class FakeCanvas {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext() {
      const w = this.width;
      return {
        fillStyle: '',
        fillRect: vi.fn(),
        drawImage: vi.fn(),
        getImageData: () => ({ data: w === 2 && !lying ? new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) : w === 2 ? flat(2, [255, 255, 255, 255]) : data }),
      };
    }
  }
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
}

describe('looksFlat: only a picture KNOWN to be empty is called empty', () => {
  it('a white result on a browser that reads pixels truthfully is flat', () => {
    stubCanvas(flat(576, [255, 255, 255, 255]));
    expect(looksFlat({} as CanvasImageSource)).toBe(true);
  });

  it('a browser that hides pixels (gives the test colours back wrong) never calls a picture empty', () => {
    stubCanvas(flat(576, [255, 255, 255, 255]), true);
    expect(looksFlat({} as CanvasImageSource)).toBe(false);
  });

  it('a real picture is not flat', () => {
    const d = flat(576, [255, 255, 255, 255]);
    d[4 * 100 + 1] = 40;
    stubCanvas(d);
    expect(looksFlat({} as CanvasImageSource)).toBe(false);
  });
});
