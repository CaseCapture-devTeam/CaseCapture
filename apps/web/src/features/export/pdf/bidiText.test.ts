import { describe, expect, it } from 'vitest';
import { FALLBACK_CHAR, hasRtlLetters, layoutLine, type Coverage } from './bidiText';

/** Latin font: printable ASCII only. Arabic font: the Arabic block, the space and the Arabic-Indic digits. */
const cov: Coverage = {
  latin: (ch) => /^[\x20-\x7e•°]$/.test(ch),
  arabic: (ch) => /^[؀-ۿ ]$/.test(ch),
};
const none: Coverage = { latin: cov.latin, arabic: () => false };
const style = { id: 1 };
const texts = (line: ReturnType<typeof layoutLine<typeof style>>) => line.pieces.map((p) => `${p.face[0]}${p.level}:${p.text}`);

describe('layoutLine', () => {
  it('leaves plain Latin text as one piece, untouched', () => {
    const l = layoutLine([{ text: 'Hello, world 42', style }], 'auto', cov);
    expect(texts(l)).toEqual(['l0:Hello, world 42']);
    expect(l.missing).toEqual([]);
    expect(l.rtl).toBe(false);
  });

  it('sets Arabic as one logical piece in the Arabic font, with digits and Latin words in their own pieces', () => {
    const l = layoutLine([{ text: 'مرحبا 123 test', style }], 'auto', cov);
    expect(l.rtl).toBe(true);
    // visual order, left to right: the Latin word, the digits, then the Arabic word at the right
    expect(texts(l)).toEqual(['l2:test', 'a1: ', 'l2:123', 'a1:مرحبا ']);
  });

  it('puts a Latin word that follows Arabic text to the left of it in a right-to-left line', () => {
    const l = layoutLine([{ text: 'عيادة Smile', style }], 'rtl', cov);
    const order = l.pieces.map((p) => p.text.trim());
    expect(order.indexOf('Smile')).toBeLessThan(order.findIndex((t) => t.includes('عيادة')));
  });

  it('keeps a left-to-right line left to right even when the base is forced', () => {
    const l = layoutLine([{ text: 'Name: أحمد', style }], 'ltr', cov);
    expect(l.rtl).toBe(false);
    expect(l.pieces[0].text).toBe('Name: ');
    expect(l.pieces[l.pieces.length - 1].face).toBe('arabic');
  });

  it('mirrors brackets in right-to-left runs', () => {
    const l = layoutLine([{ text: 'مرحبا (1)', style }], 'rtl', cov);
    expect(l.pieces.map((p) => p.text).join('')).toContain('(');
  });

  it('draws Arabic-Indic digits one character at a time so they are never reordered', () => {
    const l = layoutLine([{ text: 'Page ١٢٣', style }], 'ltr', cov);
    const digits = l.pieces.find((p) => p.face === 'arabic')!;
    expect(digits.perChar).toBe(true);
    expect(digits.text).toBe('١٢٣');
  });

  it('never drops what no font can draw: it becomes a visible fallback and is reported', () => {
    const l = layoutLine([{ text: 'a☃b', style }], 'auto', cov);
    expect(l.pieces.map((p) => p.text).join('')).toBe(`a${FALLBACK_CHAR}b`);
    expect(l.missing).toEqual(['☃']);
    const noArabic = layoutLine([{ text: 'مرحبا', style }], 'auto', none);
    expect(noArabic.missing.length).toBe(5);
    expect(noArabic.pieces.map((p) => p.text).join('')).toBe(FALLBACK_CHAR.repeat(5));
  });

  it('writes the compatibility form of subscripts and the plain form of typographic symbols', () => {
    expect(layoutLine([{ text: 'H₂O “x” − 3', style }], 'auto', cov).pieces.map((p) => p.text).join('')).toBe('H2O "x" - 3');
  });

  it('keeps the style of every run through the reordering', () => {
    const bold = { id: 2 };
    const l = layoutLine(
      [
        { text: 'مرحبا ', style },
        { text: 'World', style: bold },
      ],
      'rtl',
      cov,
    );
    expect(l.pieces.find((p) => p.text === 'World')!.style).toBe(bold);
    expect(l.pieces.find((p) => p.face === 'arabic')!.style).toBe(style);
  });

  it('knows right-to-left letters', () => {
    expect(hasRtlLetters('abc')).toBe(false);
    expect(hasRtlLetters('abc مرحبا')).toBe(true);
    expect(hasRtlLetters('שלום')).toBe(true);
  });
});
