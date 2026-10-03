// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { hexToHsl, hslToHex, contrastRatio, ensureContrast, hexToRgb, luminance, mix, rgbToHex, hueDistance, TEXT_CONTRAST, LARGE_TEXT_CONTRAST } from './color';
import { extractPalette } from './brandPalette';

/** RGBA pixels for a picture made of rectangles of colour: [hex, number of pixels]. */
function pixels(parts: [string | null, number][]): Uint8ClampedArray {
  const total = parts.reduce((n, [, k]) => n + k, 0);
  const out = new Uint8ClampedArray(total * 4);
  let i = 0;
  for (const [hex, k] of parts) {
    for (let j = 0; j < k; j++, i += 4) {
      if (hex === null) out.set([0, 0, 0, 0], i);
      else out.set([...hexToRgb(hex), 255], i);
    }
  }
  return out;
}

describe('colour maths', () => {
  it('converts hex <-> RGB <-> HSL without drifting', () => {
    expect(rgbToHex(hexToRgb('0EA5A4'))).toBe('0EA5A4');
    for (const hex of ['0EA5A4', 'C9A24B', '7C3AED', 'FFFFFF', '000000', '808080']) {
      const back = hslToHex(hexToHsl(hex));
      const [r1, g1, b1] = hexToRgb(hex);
      const [r2, g2, b2] = hexToRgb(back);
      expect(Math.max(Math.abs(r1 - r2), Math.abs(g1 - g2), Math.abs(b1 - b2))).toBeLessThanOrEqual(1);
    }
    expect(hexToHsl('FF0000')).toEqual([0, 1, 0.5]);
    expect(hexToRgb('nonsense')).toEqual([0, 0, 0]);
    expect(hexToRgb('#abc')).toEqual([170, 187, 204]);
  });

  it('has the WCAG contrast of the known pairs', () => {
    expect(contrastRatio('000000', 'FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('FFFFFF', 'FFFFFF')).toBeCloseTo(1, 5);
    expect(contrastRatio('767676', 'FFFFFF')).toBeCloseTo(4.54, 1); // the classic "just passes" grey
    expect(contrastRatio('777777', 'FFFFFF')).toBeLessThan(TEXT_CONTRAST);
    expect(contrastRatio('FFFFFF', '000000')).toBeCloseTo(contrastRatio('000000', 'FFFFFF'), 10);
    expect(luminance('FFFFFF')).toBeCloseTo(1, 5);
  });

  it('mixes and measures hue distance around the circle', () => {
    expect(mix('000000', 'FFFFFF', 0.5)).toBe('808080');
    expect(hueDistance(350, 10)).toBe(20);
    expect(hueDistance(0, 180)).toBe(180);
  });
});

describe('ensureContrast', () => {
  const lights = ['FFFFFF', 'F5F8FC', 'FBFAF7', 'EAF7F4'];
  const darks = ['0A0B0D', '0B1220', '134E4A', '1F2937'];

  it('leaves a colour that already reads untouched', () => {
    expect(ensureContrast('0F172A', 'FFFFFF')).toBe('0F172A');
  });

  it('darkens a pale colour on a light background until it reaches 4.5:1 and keeps its hue', () => {
    for (const fg of ['FDE047', '5EEAD4', 'F9A8D4', '93C5FD', '0EA5A4']) {
      for (const bg of lights) {
        const out = ensureContrast(fg, bg, TEXT_CONTRAST);
        expect(contrastRatio(out, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(TEXT_CONTRAST);
        if (contrastRatio(fg, bg) < TEXT_CONTRAST) {
          // it moved only in lightness: still the same colour family
          expect(hueDistance(hexToHsl(out)[0], hexToHsl(fg)[0])).toBeLessThan(8);
          expect(hexToHsl(out)[2]).toBeLessThan(hexToHsl(fg)[2]);
        }
      }
    }
  });

  it('lightens a dark colour on a dark background', () => {
    for (const fg of ['0369A1', '7C3AED', '334155', '115E59']) {
      for (const bg of darks) {
        const out = ensureContrast(fg, bg, TEXT_CONTRAST);
        expect(contrastRatio(out, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(TEXT_CONTRAST);
      }
    }
  });

  it('supports the large-text threshold of 3:1 (and does not over-correct for it)', () => {
    const out = ensureContrast('0EA5A4', 'FFFFFF', LARGE_TEXT_CONTRAST);
    expect(contrastRatio(out, 'FFFFFF')).toBeGreaterThanOrEqual(LARGE_TEXT_CONTRAST);
    expect(contrastRatio(out, 'FFFFFF')).toBeLessThan(TEXT_CONTRAST + 0.8);
    expect(out).not.toBe(ensureContrast('0EA5A4', 'FFFFFF', 7));
  });

  it('can reach 7:1 for any hue against white and against near-black', () => {
    for (let h = 0; h < 360; h += 15) {
      const fg = hslToHex([h, 0.8, 0.55]);
      expect(contrastRatio(ensureContrast(fg, 'FFFFFF', 7), 'FFFFFF')).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(ensureContrast(fg, '0A0B0D', 7), '0A0B0D')).toBeGreaterThanOrEqual(7);
    }
  });
});

describe('extractPalette', () => {
  it('takes the biggest colour as primary and the biggest clearly different one as accent, ignoring white, black and grey', () => {
    const px = pixels([
      ['FFFFFF', 4000], // the logo background
      ['000000', 300], // outlines
      ['888888', 500], // grey text
      ['1D4ED8', 1500], // blue (the main colour)
      ['F59E0B', 700], // amber (the accent)
    ]);
    const p = extractPalette(px)!;
    expect(p.accentFromLogo).toBe(true);
    const [hp] = hexToHsl(p.primary);
    const [ha] = hexToHsl(p.accent);
    expect(hueDistance(hp, hexToHsl('1D4ED8')[0])).toBeLessThan(10);
    expect(hueDistance(ha, hexToHsl('F59E0B')[0])).toBeLessThan(10);
  });

  it('ignores see-through pixels', () => {
    const p = extractPalette(pixels([[null, 5000], ['DC2626', 800]]))!;
    expect(hueDistance(hexToHsl(p.primary)[0], 0)).toBeLessThan(10);
  });

  it('returns null for a black-and-white or grey logo, or an empty picture', () => {
    expect(extractPalette(pixels([['FFFFFF', 3000], ['000000', 1000]]))).toBeNull();
    expect(extractPalette(pixels([['9CA3AF', 3000], ['4B5563', 1000]]))).toBeNull();
    expect(extractPalette(new Uint8ClampedArray(0))).toBeNull();
    expect(extractPalette(pixels([['DC2626', 5]]))).toBeNull(); // too few usable pixels to trust
  });

  it('derives the accent from the primary when the logo has one colour', () => {
    const p = extractPalette(pixels([['FFFFFF', 3000], ['0F766E', 900], ['0D6A63', 300]]))!;
    expect(p.accentFromLogo).toBe(false);
    expect(hueDistance(hexToHsl(p.primary)[0], hexToHsl(p.accent)[0])).toBeGreaterThanOrEqual(20);
  });

  it('merges shades of one colour into one group (a gradient is not two brand colours)', () => {
    const p = extractPalette(pixels([['1D4ED8', 900], ['2563EB', 800], ['3B82F6', 600]]))!;
    expect(p.accentFromLogo).toBe(false);
  });
});
