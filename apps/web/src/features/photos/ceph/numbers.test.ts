import { describe, expect, it } from 'vitest';
import { cleanNumberText, itemsOfRow, numberCandidates, parseNumberToken, type Cell } from './numbers';
import { TEXT_H, w } from './testkit';

const cells = (words: ReturnType<typeof w>[]): Cell[] => itemsOfRow(words, TEXT_H).flatMap((i) => (i.kind === 'cell' ? [i.cell] : []));

describe('parseNumberToken', () => {
  it('plain numbers, signs, units', () => {
    expect(parseNumberToken('84.5')).toMatchObject({ value: 84.5, sign: '', hasDecimal: true });
    expect(parseNumberToken('-2.5')).toMatchObject({ value: -2.5, sign: '-' });
    expect(parseNumberToken('+1.3')).toMatchObject({ value: 1.3, sign: '+' });
    expect(parseNumberToken('84.3°')).toMatchObject({ value: 84.3, unit: '°' });
    expect(parseNumberToken('3.2mm')).toMatchObject({ value: 3.2, unit: 'mm' });
    expect(parseNumberToken('57.2%')).toMatchObject({ value: 57.2, unit: '%' });
  });
  it('decimal comma, unicode minus, Arabic-Indic digits', () => {
    expect(parseNumberToken('82,5')?.value).toBe(82.5);
    expect(parseNumberToken('−2,5')?.value).toBe(-2.5);
    expect(parseNumberToken('٨٤٫٥')?.value).toBe(84.5);
    expect(cleanNumberText('٩٧٫٠')).toBe('97.0');
  });
  it('defect 5: the degree sign read as the letter o', () => {
    const t = parseNumberToken('82o')!;
    expect(t).toMatchObject({ value: 82, trailingO: true, unit: '°' });
    expect(parseNumberToken('5o')).toMatchObject({ value: 5, trailingO: true });
    // both readings are offered, as read first
    expect(numberCandidates(t).map((c) => [c.value, c.why]).slice(0, 2)).toEqual([[82, 'degree-o'], [820, 'zero-o']]);
  });
  it('defect 6: letters read instead of digits (O.5, l5, S4.3, 8O.5, 79.O)', () => {
    expect(parseNumberToken('O.5')).toMatchObject({ value: 0.5, repaired: true });
    expect(parseNumberToken('l5')).toMatchObject({ value: 15, repaired: true });
    expect(parseNumberToken('S4.3')).toMatchObject({ value: 54.3, repaired: true });
    expect(parseNumberToken('8O.5')?.value).toBe(80.5);
    expect(parseNumberToken('79.O')?.value).toBe(79);
    expect(parseNumberToken('B2.1')?.value).toBe(82.1);
    expect(parseNumberToken('Z.5')?.value).toBe(2.5);
  });
  it('words are not numbers', () => {
    for (const t of ['SNA', 'Normal', 'U1', 'S', 'lol', '-', '°', 'mm', '12/03/2025', '82.03.5']) expect(parseNumberToken(t), t).toBeNull();
  });
});

describe('numberCandidates', () => {
  it('defect 6: a lost decimal point is offered as a repair (cheaper in a column that has decimals)', () => {
    const c = numberCandidates(parseNumberToken('845')!, { decimalColumn: true });
    expect(c[0]).toMatchObject({ value: 845, cost: 0 });
    expect(c.find((x) => x.value === 84.5)).toMatchObject({ why: 'decimal', cost: 0.3 });
    expect(numberCandidates(parseNumberToken('845')!, { decimalColumn: false }).find((x) => x.value === 84.5)!.cost).toBeGreaterThan(0.3);
    expect(numberCandidates(parseNumberToken('84.5')!).some((x) => x.why === 'decimal')).toBe(false);
  });
  it('a lost minus is offered too, at a cost, and cheaply in a column that prints plus signs', () => {
    const plain = numberCandidates(parseNumberToken('2.5')!, {});
    expect(plain.find((c) => c.value === -2.5)!.cost).toBeGreaterThan(0.5);
    const signed = numberCandidates(parseNumberToken('2.5')!, { signedColumn: true });
    expect(signed.find((c) => c.value === -2.5)!.cost).toBeLessThan(signed.find((c) => c.value === 2.5)!.cost);
    expect(numberCandidates(parseNumberToken('2.5')!, { signRepair: false }).some((c) => c.value === -2.5)).toBe(false);
  });
});

describe('itemsOfRow: cells of a row', () => {
  it('defect 4: a detached minus belongs to the number after it ("Wits - 2.5")', () => {
    const [c] = cells([w('Wits', 40, 100), w('-', 300, 100, 92, 10), w('2.5', 320, 100)]);
    expect(c.num.value).toBe(-2.5);
  });
  it('defect 4: "0.0 - 3.1" is a range (not two values, not a minus) when the dash sits between two numbers', () => {
    const cs = cells([w('0.0', 300, 100), w('-', 345, 100, 92, 10), w('3.1', 365, 100)]);
    expect(cs).toHaveLength(1);
    expect(cs[0].range?.value).toBe(3.1);
  });
  it('a dash closer to the second number than to the first is its sign (two cells in two columns)', () => {
    const cs = cells([w('0.0', 300, 100), w('-', 520, 100, 92, 10), w('3.1', 535, 100)]);
    expect(cs.map((c) => c.num.value)).toEqual([0, -3.1]);
  });
  it('split decimals are joined: "84" ".5", "84." "5", "8" "4.5"', () => {
    expect(cells([w('84', 300, 100), w('.5', 324, 100)])[0].num.value).toBe(84.5);
    expect(cells([w('84.', 300, 100), w('5', 336, 100)])[0].num.value).toBe(84.5);
    expect(cells([w('8', 300, 100), w('4.5', 311, 100)])[0].num.value).toBe(84.5);
  });
  it('two numbers far apart are never joined', () => {
    expect(cells([w('84', 300, 100), w('5', 420, 100)]).map((c) => c.num.value)).toEqual([84, 5]);
  });
  it('the unit may be a word of its own', () => {
    expect(cells([w('98.7', 300, 100), w('°', 350, 100, 92, 10)])[0].num).toMatchObject({ value: 98.7, unit: '°' });
    expect(cells([w('2.5', 300, 100), w('mm', 340, 100)])[0].num).toMatchObject({ value: 2.5, unit: 'mm' });
  });
  it('mean ± sd is one cell with its spread', () => {
    const [c] = cells([w('82.0', 300, 100), w('±', 350, 100, 92, 10), w('3.5', 370, 100)]);
    expect(c.num.value).toBe(82);
    expect(c.sd?.value).toBe(3.5);
  });
  it('words stay words', () => {
    expect(itemsOfRow([w('Upper', 40, 100), w('Lip', 100, 100)], TEXT_H).every((i) => i.kind === 'word')).toBe(true);
  });
});
