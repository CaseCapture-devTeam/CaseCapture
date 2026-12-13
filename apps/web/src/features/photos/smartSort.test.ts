import { describe, expect, it } from 'vitest';
import { analyzePixels, looksLikeScan, type ImageStats } from './classifier';
import { parseExifCamera } from './phase/exifDate';
import { matchByLikeness } from './phase/pairs';
import { toB64 } from './sorter/embed';
import { decide } from './sorter/decide';
import { BRAIN_DIM, type SorterBrain } from '@casecapture/shared';
import { getSpecialty } from '@/app/stores';
import { photoCategoriesFor } from '@/features/specialties/catalog';

const S = 60;

/** A 60×60 picture: `paint(x, y)` gives each pixel's colour. */
function picture(paint: (x: number, y: number) => [number, number, number]): Uint8ClampedArray {
  const d = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const [r, g, b] = paint(x, y);
      const i = (y * S + x) * 4;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  return d;
}

/** A rendered scan: a flat dark-gray background with a smooth arch of teeth (ivory) on gum (pink). */
const scanRender = () =>
  analyzePixels(
    picture((x, y) => {
      const dx = (x - 30) / 22, dy = (y - 34) / 18;
      const r = dx * dx + dy * dy;
      if (r < 0.55) return [205, 120, 125]; // gum, flat
      if (r < 1) return [235, 228, 210]; // teeth, flat
      return [60, 64, 70]; // the background
    }),
    S,
    1200,
    900,
  );

/** A camera photo of the mouth: grainy, a border of lips and cheek with many colours. */
const mouthPhoto = () => {
  let seed = 7;
  const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 23) - 11;
  return analyzePixels(
    picture((x, y) => {
      const edge = x < 6 || x > 53 || y < 6 || y > 53;
      if (edge) return [190 + noise() + (x % 7) * 3, 120 + noise() + (y % 5) * 4, 110 + noise()]; // lips / cheek, textured
      if (y > 24 && y < 36) return [235 + noise(), 228 + noise(), 210 + noise()];
      return [200 + noise(), 110 + noise(), 120 + noise()];
    }),
    S,
    4000,
    3000,
  );
};

describe('scan clues', () => {
  it('reads a flat border and smooth surfaces on a rendered scan, not on a camera photo', () => {
    const scan = scanRender();
    const photo = mouthPhoto();
    expect(scan.borderUniform).toBeGreaterThan(0.85);
    expect(scan.smoothFrac).toBeGreaterThan(0.65);
    expect(photo.smoothFrac!).toBeLessThan(scan.smoothFrac!);
  });

  it('calls a rendered scan a scan, and never a photo that names its camera', () => {
    expect(looksLikeScan('IMG_1.png', scanRender(), null)).toMatchObject({ scan: true, sure: true });
    expect(looksLikeScan('IMG_1.jpg', scanRender(), true).scan).toBe(false);
    expect(looksLikeScan('IMG_2.jpg', mouthPhoto(), null).scan).toBe(false);
  });

  it('trusts a scanner name, but not a scanned document', () => {
    expect(looksLikeScan('Trios_upper.png', null, null)).toMatchObject({ scan: true, sure: true });
    expect(looksLikeScan('scanned_document.jpg', null, null).scan).toBe(false);
  });

  it('never calls a gray X-ray a scan', () => {
    const gray: ImageStats = { ...scanRender(), chroma: 2, colorFrac: 0, grayChroma: 1, grayColorFrac: 0, darkFrac: 0.4, skinFrac: 0, oralFrac: 0 };
    expect(looksLikeScan('x.png', gray, null).scan).toBe(false);
  });
});

describe('camera in the file', () => {
  /** A tiny JPEG with an EXIF block whose first directory holds the given ASCII tags. */
  function jpegWith(tags: Array<[number, string]>): Uint8Array {
    const entries = tags.length;
    const ifdSize = 2 + entries * 12 + 4;
    const strings = tags.map(([, t]) => t + '\0');
    const dataStart = 8 + ifdSize;
    const tiff: number[] = [0x49, 0x49, 42, 0, 8, 0, 0, 0, entries & 255, entries >> 8];
    let off = dataStart;
    tags.forEach(([tag], k) => {
      const len = strings[k]!.length;
      tiff.push(tag & 255, tag >> 8, 2, 0, len & 255, (len >> 8) & 255, 0, 0, off & 255, (off >> 8) & 255, 0, 0);
      off += len;
    });
    tiff.push(0, 0, 0, 0);
    for (const s of strings) for (const ch of s) tiff.push(ch.charCodeAt(0));
    const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const len = app1.length + 2;
    return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, ...app1, 0xff, 0xda]);
  }

  it('says yes when the file names a maker or a model, no when it names none, unknown for other files', () => {
    expect(parseExifCamera(jpegWith([[0x010f, 'Canon']]))).toBe(true);
    expect(parseExifCamera(jpegWith([[0x0110, 'iPhone 15']]))).toBe(true);
    expect(parseExifCamera(jpegWith([]))).toBe(false);
    expect(parseExifCamera(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });
});

describe('before and after by likeness', () => {
  const fp = (...head: number[]) => {
    const v = new Int8Array(64);
    head.forEach((x, i) => (v[i] = x));
    return toB64(v);
  };

  it('pairs each start photo with the final photo that looks most alike, whatever their order', () => {
    const starts = [{ embed: fp(100, 0, 0) }, { embed: fp(0, 100, 0) }];
    const finals = [{ embed: fp(0, 90, 10) }, { embed: fp(95, 5, 0) }];
    expect(matchByLikeness(starts, finals)).toEqual([
      [0, 1],
      [1, 0],
    ]);
  });

  it('keeps the old order for photos with no fingerprint', () => {
    expect(matchByLikeness([{}, {}], [{}, {}])).toEqual([
      [0, 0],
      [1, 1],
    ]);
  });
});

describe('the shared brain inside the sorter', () => {
  // a toy brain: the 'face' row wins through its bias alone (no real picture involved)
  const toyBrain = (on: ('face' | 'intra')[]): SorterBrain => ({
    xv: 1,
    classes: ['face', 'intra'],
    on,
    tau: 0.9,
    mean: new Array(BRAIN_DIM).fill(0),
    std: new Array(BRAIN_DIM).fill(1),
    W: [new Array(BRAIN_DIM).fill(0), new Array(BRAIN_DIM).fill(0)],
    b: [5, 0],
  });
  const stats: ImageStats = { gr: 1, redness: 0, oralFrac: 0.05, skinFrac: 0.02, whiteFrac: 0.1, colorFrac: 0.5, edgeFrac: 0.1, w: 1200, h: 900, teethFrac: 0, gumTeethFrac: 0, chroma: 40, skinCenterFrac: 0, grayChroma: 30, grayColorFrac: 0.5, darkFrac: 0.1 };
  const cats = photoCategoriesFor(getSpecialty('ortho'));
  const ask = (on: ('face' | 'intra')[]) =>
    decide({ name: 'IMG-20260804-WA0001.jpg', stats, face: null, embed: new Int8Array(64), camera: true, corrections: [], shared: { version: 1, protos: {}, brain: toyBrain(on) }, specialty: 'ortho', cats });

  it('a kind that passed the trust gate: the brain places the photo, sure', () => {
    expect(ask(['face'])).toMatchObject({ kind: 'face', sure: true, source: 'brain' });
  });

  it('a kind that has not passed yet: the brain is not used, whatever it says', () => {
    expect(ask([]).source).not.toBe('brain');
    expect(ask(['intra']).source).not.toBe('brain');
  });
});
