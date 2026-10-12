import { describe, expect, it } from 'vitest';
import type { EngineLine } from '../reader/engine';
import type { Word } from '../reader/types';
import { mergeReadings } from './receiptMerge';

/** Small hand-made boxes (invented words); the real layouts are pinned in receiptRead.test.ts through the sample fixture. */

const SIZE = { width: 1000, height: 1000 };
const w = (text: string, x0: number, y0: number, x1: number, y1: number, conf = 90): Word => ({ text, conf, x0, y0, x1, y1 });
const line = (...words: Word[]): EngineLine => ({
  text: words.map((x) => x.text).join(' '),
  conf: 90,
  x0: Math.min(...words.map((x) => x.x0)),
  y0: Math.min(...words.map((x) => x.y0)),
  x1: Math.max(...words.map((x) => x.x1)),
  y1: Math.max(...words.map((x) => x.y1)),
  words,
});

describe('mergeReadings: only the English reading', () => {
  it('puts words that sit on one visual row together, left to right, and rows top to bottom', () => {
    const eng = [
      line(w('482019375561', 600, 300, 800, 320)),
      line(w('Date:', 80, 400, 150, 422)),
      line(w('Reference', 80, 301, 200, 321)),
      line(w('12/10/2026', 600, 402, 760, 421)),
    ];
    expect(mergeReadings(eng, null, SIZE).lines).toEqual(['Reference 482019375561', 'Date: 12/10/2026']);
  });
  it('keeps a small word beside a tall number on the number row, and the next printed line apart', () => {
    const eng = [line(w('650', 200, 100, 400, 200)), line(w('ce', 440, 140, 560, 200)), line(w('Transfer', 300, 240, 400, 262)), line(w('Amount', 410, 240, 520, 262))];
    expect(mergeReadings(eng, null, SIZE).lines).toEqual(['650 ce', 'Transfer Amount']);
  });
});

describe('mergeReadings: both readings', () => {
  it('takes the digits of a mixed word from the English reading and keeps the mixed words around it', () => {
    const mixed = [line(w('Reference', 80, 300, 200, 320), w('4820I9375S61', 600, 300, 800, 320))];
    const eng = [line(w('Reference', 80, 300, 200, 320)), line(w('482019375561', 600, 300, 800, 320))];
    expect(mergeReadings(eng, mixed, SIZE).lines).toEqual(['Reference 482019375561']);
  });
  it('drops a digit word that the English reading did not see (it is not believed)', () => {
    const mixed = [line(w('Total', 80, 300, 200, 320), w('1201', 600, 300, 800, 320))];
    const eng = [line(w('Total', 80, 300, 200, 320))];
    expect(mergeReadings(eng, mixed, SIZE).lines).toEqual(['Total']);
  });
  it('lets an English number speak for one mixed word only (no number twice)', () => {
    const mixed = [line(w('5', 600, 300, 640, 320), w('5', 650, 300, 700, 320))];
    const eng = [line(w('55', 600, 300, 700, 320))];
    expect(mergeReadings(eng, mixed, SIZE).lines).toEqual(['55']);
  });
  it('joins the English words under a mixed digit word that spans two of them', () => {
    const mixed = [line(w('9', 600, 300, 800, 320))];
    const eng = [line(w('12', 600, 300, 690, 320)), line(w('10', 700, 300, 800, 320))];
    expect(mergeReadings(eng, mixed, SIZE).lines).toEqual(['12 10']);
  });
  it('adds an unused English number to the row it sits on, or as a row of its own at its height', () => {
    const mixed = [line(w('Fees', 80, 100, 200, 120)), line(w('Note', 80, 500, 180, 520))];
    const eng = [line(w('0.00', 600, 101, 700, 121)), line(w('777', 300, 300, 400, 320)), line(w('x@bank', 300, 700, 400, 720))];
    expect(mergeReadings(eng, mixed, SIZE).lines).toEqual(['Fees 0.00', '777', 'Note', 'x@bank']);
  });
  it('keeps the engine word order for a right-to-left row (it is not sorted by x) and keeps words without digits', () => {
    const mixed = [line(w('الرسوم', 700, 100, 800, 120), w('1', 400, 100, 420, 120), w('جنيه', 300, 100, 380, 120))];
    const eng = [line(w('1', 400, 100, 420, 120))];
    expect(mergeReadings(eng, mixed, SIZE).lines).toEqual(['الرسوم 1 جنيه']);
  });
  it('lets the English reading spell an address, and does not repeat it as an unused word', () => {
    const mixed = [line(w('To', 80, 300, 140, 320), w('lab.partnr@instapay', 200, 300, 500, 320))];
    const eng = [line(w('lab.partner@instapay', 200, 300, 500, 320))];
    expect(mergeReadings(eng, mixed, SIZE).lines).toEqual(['To lab.partner@instapay']);
  });
  it('a row left with nothing disappears', () => {
    const mixed = [line(w('٣٠٠', 100, 100, 200, 120)), line(w('Note', 80, 300, 180, 320))];
    expect(mergeReadings([], mixed, SIZE).lines).toEqual(['Note']);
  });
});

describe('mergeReadings: the biggest number', () => {
  const small = (n: number) => Array.from({ length: n }, (_, i) => line(w(`word${i}`, 80, 100 + i * 40, 200, 120 + i * 40)));
  it('is the tallest clean number when it is tall enough and far taller than the usual text', () => {
    const eng = [...small(6), line(w('4,300', 200, 600, 460, 680))]; // 8 % of the height, 4x the usual 20
    expect(mergeReadings(eng, null, SIZE).bigNumber).toBe('4,300');
  });
  it('is not a stray digit read from an icon (3.8 % of the height)', () => {
    const eng = [...small(6), line(w('4', 700, 600, 730, 638))];
    expect(mergeReadings(eng, null, SIZE).bigNumber).toBeUndefined();
  });
  it('is never a single digit, however tall, and a taller stray digit does not hide the real amount (measured on a photographed screen)', () => {
    expect(mergeReadings([...small(6), line(w('4', 700, 300, 780, 434))], null, SIZE).bigNumber).toBeUndefined();
    const eng = [...small(6), line(w('4', 700, 300, 780, 434)), line(w('4,300', 200, 600, 460, 691))];
    expect(mergeReadings(eng, null, SIZE).bigNumber).toBe('4,300');
    expect(mergeReadings([...small(6), line(w('10', 300, 600, 420, 706))], null, SIZE).bigNumber).toBe('10');
  });
  it('is not there when two numbers are about as tall (nothing is clearly the amount)', () => {
    const eng = [...small(6), line(w('650', 200, 600, 400, 680)), line(w('120', 200, 700, 400, 770))];
    expect(mergeReadings(eng, null, SIZE).bigNumber).toBeUndefined();
  });
  it('needs a clean number: a date or a word is never it', () => {
    const eng = [...small(6), line(w('12/10/2026', 200, 600, 460, 680)), line(w('Hello', 200, 800, 460, 880))];
    expect(mergeReadings(eng, null, SIZE).bigNumber).toBeUndefined();
  });
  it('is not there when everything on the picture is tall (large text all over)', () => {
    const eng = Array.from({ length: 6 }, (_, i) => line(w(`w${i}`, 80, 50 + i * 120, 200, 110 + i * 120))).concat(line(w('300', 200, 800, 400, 870)));
    expect(mergeReadings(eng, null, SIZE).bigNumber).toBeUndefined();
  });
});

describe('mergeReadings: Arabic numerals', () => {
  it('are noticed in the mixed reading below the status bar', () => {
    const mixed = [line(w('الإجمالي', 700, 500, 800, 520), w('٣٠٠', 300, 500, 380, 520))];
    expect(mergeReadings([], mixed, SIZE).arabicDigits).toBe(true);
  });
  it('do not count in the status bar (the clock at the very top), nor does a screen without any', () => {
    expect(mergeReadings([], [line(w('٩:٢٧', 400, 30, 500, 60))], SIZE).arabicDigits).toBe(false);
    expect(mergeReadings([], [line(w('300', 400, 500, 500, 520))], SIZE).arabicDigits).toBe(false);
  });
  it('count Persian digits too, and are never reported by the English-only merge', () => {
    expect(mergeReadings([], [line(w('۳۰۰', 400, 500, 500, 520))], SIZE).arabicDigits).toBe(true);
    expect(mergeReadings([line(w('300', 400, 500, 500, 520))], null, SIZE).arabicDigits).toBe(false);
  });
});
