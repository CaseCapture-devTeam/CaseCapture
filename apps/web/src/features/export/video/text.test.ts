import { describe, expect, it } from 'vitest';
import { layoutText, pieces } from './text';

const measure = (s: string) => s.length * 10;
const base = { size: 20, lh: 30, space: 10 } as const;

describe('pieces', () => {
  it('splits English into words', () => {
    expect(pieces('Whitening in the clinic', false)).toEqual(['Whitening', 'in', 'the', 'clinic']);
  });

  it('keeps a run of words without Arabic letters as ONE piece in Arabic (a phone number, a Latin name, a number)', () => {
    expect(pieces('اتصل على +20 100 555 0142 الآن', true)).toEqual(['اتصل', 'على', '+20 100 555 0142', 'الآن']);
    expect(pieces('مع Dr. Salma Farouk اليوم', true)).toEqual(['مع', 'Dr. Salma Farouk', 'اليوم']);
  });
});

describe('layoutText', () => {
  it('lays English out from the left, line by line', () => {
    const l = layoutText('aaa bbb ccc ddd', measure, { ...base, maxW: 70, rtl: false, align: 'start' });
    expect(l.lines).toBe(2);
    expect(l.toks.map((t) => [t.s, t.x, t.line])).toEqual([
      ['aaa', 0, 0],
      ['bbb', 40, 0],
      ['ccc', 0, 1],
      ['ddd', 40, 1],
    ]);
    expect(l.height).toBe(60);
  });

  it('lays Arabic out from the right edge, in reading order', () => {
    const l = layoutText('واحد اثنان', measure, { ...base, maxW: 200, rtl: true, align: 'start' });
    const first = l.toks[0]!;
    const second = l.toks[1]!;
    expect(first.s).toBe('واحد');
    expect(first.x + first.w).toBe(200);
    expect(second.x + second.w).toBe(first.x - 10);
  });

  it('centres each line', () => {
    const l = layoutText('abc', measure, { ...base, maxW: 100, rtl: false, align: 'center' });
    expect(l.toks[0]!.x).toBe(35);
    const r = layoutText('abc', measure, { ...base, maxW: 100, rtl: true, align: 'center' });
    expect(r.toks[0]!.x).toBe(35);
  });

  it('a word wider than the box stays on a line of its own instead of being lost', () => {
    const l = layoutText('abcdefghijklmnop zz', measure, { ...base, maxW: 50, rtl: false, align: 'start' });
    expect(l.toks.map((t) => t.s)).toEqual(['abcdefghijklmnop', 'zz']);
    expect(l.lines).toBe(2);
  });

  it('an empty text has no pieces and no height', () => {
    const l = layoutText('   ', measure, { ...base, maxW: 100, rtl: false, align: 'start' });
    expect(l.toks).toEqual([]);
    expect(l.height).toBe(0);
  });
});
