import { describe, expect, it } from 'vitest';
import { columnsOf, estimateSkew, isNumeric, mergeSplitTokens, rowCells, rowsOf, xHeight } from './layout';
import type { Word } from './types';

const w = (text: string, x: number, y: number, width = text.length * 11, h = 20, conf = 90): Word => ({ text, conf, x0: x, y0: y, x1: x + width, y1: y + h });

/** Turn a picture of words by `deg` degrees clockwise about the top-left corner (what a tilted scan does to the boxes). */
function tilt(words: Word[], deg: number, jitter = 0): Word[] {
  const a = (deg * Math.PI) / 180;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * jitter;
  return words.map((v) => {
    const cx = (v.x0 + v.x1) / 2;
    const cy = (v.y0 + v.y1) / 2;
    const nx = cx * Math.cos(a) - cy * Math.sin(a) + rnd();
    const ny = cx * Math.sin(a) + cy * Math.cos(a) + rnd();
    const hw = (v.x1 - v.x0) / 2;
    const hh = (v.y1 - v.y0) / 2;
    return { ...v, x0: nx - hw, x1: nx + hw, y0: ny - hh, y1: ny + hh };
  });
}

/** A ceph-report-like table: name, then three numeric columns (norm, value, deviation). Row 4 has no deviation. */
function table(): { words: Word[]; names: string[] } {
  const names = ['SNA', 'SNB', 'ANB', 'Wits', 'FMA', 'IMPA', 'Interincisal', 'Overjet'];
  const words: Word[] = [];
  names.forEach((n, i) => {
    const y = 100 + i * 36;
    words.push(w(n, 60, y));
    words.push(w(`${80 + i}.0`, 420, y, 44));
    words.push(w(`${81 + i}.5`, 560, y, 44));
    if (i !== 3) words.push(w(i % 2 ? `-${i}.5` : `+${i}.5`, 700, y, 48));
  });
  return { words, names };
}

describe('xHeight', () => {
  it('is the median box height of real words (rules and bullets do not count)', () => {
    const words = [w('abc', 0, 0, 30, 20), w('def', 40, 0, 30, 22), w('ghi', 80, 0, 30, 18), w('---', 0, 30, 200, 2), w('|', 0, 40, 3, 90)];
    expect(xHeight(words)).toBe(20);
  });
  it('is 0 for no words', () => {
    expect(xHeight([])).toBe(0);
  });
});

describe('rowsOf', () => {
  it('groups a flat table into its rows, words left to right, rows top to bottom', () => {
    const { words, names } = table();
    const rows = rowsOf([...words].reverse());
    expect(rows).toHaveLength(names.length);
    expect(rows.map((r) => r.words[0].text)).toEqual(names);
    expect(rows[3].words).toHaveLength(3);
    expect(rows[0].words.map((x) => x.text)).toEqual(['SNA', '80.0', '81.5', '+0.5']);
  });

  it.each([1, 2, 3, -2.5])('keeps rows together when the page is tilted %s degrees (no fixed y band)', (deg) => {
    const { words, names } = table();
    const rows = rowsOf(tilt(words, deg, 1.5));
    expect(rows).toHaveLength(names.length);
    expect(rows.map((r) => r.words[0].text)).toEqual(names);
    expect(rows[0].words).toHaveLength(4);
    expect(rows[3].words).toHaveLength(3);
  });

  it('fits a line per row: a tilted row reports its slope', () => {
    const { words } = table();
    const rows = rowsOf(tilt(words, 2));
    const s = Math.tan((2 * Math.PI) / 180);
    for (const r of rows.filter((x) => x.words.length >= 3)) expect(r.slope).toBeCloseTo(s, 2);
  });

  it('keeps a title in larger type on its own row and two close lines apart', () => {
    const words = [w('Cephalometric', 60, 20, 200, 34), w('Report', 280, 20, 100, 34), w('SNA', 60, 100), w('82.0', 300, 100, 44), w('SNB', 60, 124), w('79.0', 300, 124, 44)];
    const rows = rowsOf(words);
    expect(rows.map((r) => r.words.map((x) => x.text).join(' '))).toEqual(['Cephalometric Report', 'SNA 82.0', 'SNB 79.0']);
  });

  it('puts a small word (a dot, a degree sign) on the row of its neighbours', () => {
    const rows = rowsOf([w('SNA', 60, 100), w('82.0', 200, 100, 44), w('°', 248, 99, 8, 8), w('SNB', 60, 140)]);
    expect(rows).toHaveLength(2);
    expect(rows[0].words.map((x) => x.text)).toEqual(['SNA', '82.0', '°']);
  });

  it('ignores empty and broken words, and handles no words', () => {
    expect(rowsOf([])).toEqual([]);
    expect(rowsOf([w('  ', 0, 0), { ...w('x', 0, 0), x1: NaN }])).toEqual([]);
    expect(rowsOf([w('one', 0, 0)])).toHaveLength(1);
  });
});

describe('estimateSkew', () => {
  it('is about 0 for a straight page', () => {
    expect(Math.abs(estimateSkew(table().words))).toBeLessThan(0.15);
  });
  it.each([1, 2, 3, -1.5, -3])('measures a page turned %s degrees', (deg) => {
    expect(estimateSkew(tilt(table().words, deg, 1))).toBeCloseTo(deg, 0);
    expect(Math.abs(estimateSkew(tilt(table().words, deg, 1)) - deg)).toBeLessThan(0.35);
  });
  it('is 0 when there is too little text to tell', () => {
    expect(estimateSkew([])).toBe(0);
    expect(estimateSkew([w('SNA', 0, 0), w('82', 100, 0)])).toBe(0);
  });
});

describe('mergeSplitTokens', () => {
  it('joins "84" ".5" into "84.5" when the gap is tiny', () => {
    const out = mergeSplitTokens([w('SNB', 60, 100), w('84', 300, 100, 22), w('.5', 324, 100, 12)]);
    expect(out.map((x) => x.text)).toEqual(['SNB', '84.5']);
    const merged = out[1];
    expect([merged.x0, merged.x1]).toEqual([300, 336]);
    expect(merged.conf).toBe(90);
  });
  it('joins "84." "5", a lone minus sign and digit pieces', () => {
    expect(mergeSplitTokens([w('84.', 300, 100, 24), w('5', 326, 100, 11)]).map((x) => x.text)).toEqual(['84.5']);
    expect(mergeSplitTokens([w('-', 300, 100, 8), w('3.2', 310, 100, 33)]).map((x) => x.text)).toEqual(['-3.2']);
    expect(mergeSplitTokens([w('8', 300, 100, 11), w('4.5', 311.5, 100, 33)]).map((x) => x.text)).toEqual(['84.5']);
  });
  it('keeps the lowest confidence of the pieces', () => {
    const out = mergeSplitTokens([w('84', 300, 100, 22, 20, 95), w('.5', 324, 100, 12, 20, 40)]);
    expect(out[0].conf).toBe(40);
  });
  it('leaves separate numbers apart when the gap is a real space or a column', () => {
    expect(mergeSplitTokens([w('84', 300, 100, 22), w('.5', 340, 100, 12)])).toHaveLength(2);
    expect(mergeSplitTokens([w('82.0', 300, 100, 44), w('84.5', 360, 100, 44)])).toHaveLength(2);
    expect(mergeSplitTokens([w('SNA', 60, 100), w('-', 200, 100, 8), w('3', 300, 100, 11)])).toHaveLength(3);
  });
  it('does not join across rows', () => {
    expect(mergeSplitTokens([w('84', 300, 100, 22), w('.5', 324, 140, 12)])).toHaveLength(2);
  });
  it('works on a tilted page', () => {
    const out = mergeSplitTokens(tilt([w('SNB', 60, 100), w('84', 600, 100, 22), w('.5', 624, 100, 12), w('SNA', 60, 140), w('82.0', 600, 140, 44)], 2));
    expect(out.map((x) => x.text)).toEqual(['SNB', '84.5', 'SNA', '82.0']);
  });
});

describe('isNumeric', () => {
  it('accepts printed numbers with sign, decimal comma and unit mark, and nothing else', () => {
    for (const t of ['82', '82.0', '-3.5', '+2,5', '−3.5', '84.5°', '12%']) expect(isNumeric(t)).toBe(true);
    for (const t of ['SNA', '82.0.1', '', '±2', '3.5mm']) expect(isNumeric(t)).toBe(false);
  });
});

describe('columnsOf', () => {
  it('finds the three numeric columns of the table', () => {
    const rows = rowsOf(table().words);
    const cols = columnsOf(rows);
    expect(cols).toHaveLength(3);
    expect(cols.map((c) => c.cells.length)).toEqual([8, 8, 7]);
    expect(cols[0].cx).toBeLessThan(cols[1].cx);
    expect(cols[1].cx).toBeLessThan(cols[2].cx);
  });

  it('still finds them on a tilted page', () => {
    const cols = columnsOf(rowsOf(tilt(table().words, 0.5, 1)));
    expect(cols).toHaveLength(3);
  });

  it('puts left-aligned, right-aligned and centred numbers of different widths in one column', () => {
    const rows = rowsOf([
      w('a', 10, 10), w('5', 400, 10, 11), w('b', 10, 50), w('123.45', 400, 50, 66), w('c', 10, 90), w('12.5', 400, 90, 44),
      w('d', 10, 130), w('7.5', 540, 130, 33), w('e', 10, 170), w('7.5', 520, 170, 33),
    ]);
    const cols = columnsOf(rows);
    expect(cols).toHaveLength(2);
    expect(cols[0].cells).toHaveLength(3);
    expect(cols[1].cells).toHaveLength(2);
  });

  it('tells which row has no value in a column', () => {
    const rows = rowsOf(table().words);
    const cols = columnsOf(rows);
    const cells = rowCells(3, cols);
    expect(cells.map((c) => c?.text ?? null)).toEqual(['83.0', '84.5', null]);
    expect(rowCells(0, cols).every(Boolean)).toBe(true);
  });

  it('drops columns with a single number, and handles no numbers', () => {
    expect(columnsOf(rowsOf([w('SNA', 0, 0), w('82', 200, 0, 22), w('SNB', 0, 40)]))).toEqual([]);
    expect(columnsOf([])).toEqual([]);
    expect(columnsOf(rowsOf([w('SNA', 0, 0), w('82', 200, 0, 22), w('SNB', 0, 40)]), 1)).toHaveLength(1);
  });
});
