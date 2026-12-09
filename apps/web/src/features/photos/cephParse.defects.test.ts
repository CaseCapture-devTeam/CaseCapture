/** One test for each known fault of the old parser (numbered as in the rebuild brief), on plain text. The page-level faults are in ceph/table.test.ts. */
import { describe, expect, it } from 'vitest';
import * as readModule from './cephRead';
import { parseCeph, type CephKey, type CephParse } from './cephParse';

const values = (p: CephParse): Partial<Record<CephKey, number>> => Object.fromEntries(p.readings.map((r) => [r.key, r.value]));
const get = (p: CephParse, k: CephKey) => p.readings.find((r) => r.key === k);

describe('defect 1: columns bound by ordinal position', () => {
  it('"Norm Value Diff" with the value cell unread: the norm is not taken for the patient, and what is returned is a low guess', () => {
    const r = get(parseCeph('Measurement Norm Value Diff\nSNA 82.0 2.5'), 'sna');
    // 82.0 is the norm: it may only come back as an unsure, flagged number
    expect(r === undefined || (r.level === 'low' && r.flags.length > 0)).toBe(true);
  });
  it('where the position is not in doubt the header is used', () => {
    expect(values(parseCeph('Measurement Norm Value Diff\nSNA 82.0 84.5 2.5'))).toEqual({ sna: 84.5 });
  });
});

describe('defect 2: header mapping expiry', () => {
  it('the header still holds after 40 rows', () => {
    const filler = Array.from({ length: 40 }, () => 'Z-angle 2.5 3.2 0.7').join('\n');
    const p = parseCeph(`Measurement Norm Value Diff\n${filler}\nSNA 82.0 82.0 0.0`);
    expect(get(p, 'sna')).toMatchObject({ value: 82, flags: [] }); // the value equals the norm, and the header says which is which
  });
  it('a row with more numbers than header roles still uses the header', () => {
    expect(values(parseCeph('Measurement Norm Value\nSNA 82.0 84.5 2.5'))).toEqual({ sna: 84.5 });
  });
});

describe('defect 3: reading stops after 10 values', () => {
  it('the old CEPH_ENOUGH is gone: the stop rule is "every label has a verified value"', () => {
    expect('CEPH_ENOUGH' in readModule).toBe(false);
  });
});

describe('defect 4: minus signs and ranges', () => {
  it('"Wits - 2.5" keeps its minus', () => {
    expect(values(parseCeph('Wits - 2.5'))).toEqual({ wits: -2.5 });
    expect(values(parseCeph('Wits - 2.5 mm'))).toEqual({ wits: -2.5 });
  });
  it('"0.0 - 3.1" in the value area is a norm and a negative value when the header has a column for each', () => {
    expect(values(parseCeph('Measurement Norm Value\nWits 0.0 - 3.1'))).toEqual({ wits: -3.1 });
  });
  it('without such a header a spaced ascending pair is still a range (both are left out)', () => {
    expect(values(parseCeph('SNA 80 - 84'))).toEqual({});
    expect(values(parseCeph('SNA 84.5 (80-84)'))).toEqual({ sna: 84.5 });
  });
});

describe('defect 5: degree sign read as the letter o', () => {
  it('"82o" is 82 degrees, not 820', () => {
    expect(values(parseCeph('SNA 82o'))).toEqual({ sna: 82 });
    expect(values(parseCeph('SNA 84.5o'))).toEqual({ sna: 84.5 });
  });
  it('"5o" is 5 degrees where 5 is believable (ANB), not 50', () => {
    expect(values(parseCeph('ANB 5o'))).toEqual({ anb: 5 });
  });
  it('a zero read as o is told from a degree sign by the range ("IMPA 9o" is 90)', () => {
    expect(values(parseCeph('IMPA 9o'))).toEqual({ impa: 90 });
    expect(get(parseCeph('IMPA 9o'), 'impa')!.level).not.toBe('high');
  });
});

describe('defect 6: repairs', () => {
  it.each([
    ['SNA S4.3', 54.3], // not believable for SNA: dropped below
    ['IMPA 9l.0', 91],
    ['FMA l5.5', 15.5],
    ['IMPA 9O.5', 90.5],
    ['IMPA 9B.0', 98],
    ['U1-SN l08.4', 108.4],
    ['Wits O.5', 0.5],
  ] as [string, number][])('%s', (text, want) => {
    const p = parseCeph(text);
    if (text.startsWith('SNA S4.3')) expect(values(p)).toEqual({}); // 54.3 is outside the believable range of SNA
    else expect(Object.values(values(p))[0]).toBe(want);
  });
  it('split decimals are joined: "84 .5", "84. 5"', () => {
    expect(values(parseCeph('SNA 84 .5'))).toEqual({ sna: 84.5 });
    expect(values(parseCeph('SNA 84. 5'))).toEqual({ sna: 84.5 });
  });
  it('a lost decimal point ("845") is put back when only that makes it believable, and the reading is not "clear"', () => {
    const r = get(parseCeph('SNA 845'), 'sna')!;
    expect(r.value).toBe(84.5);
    expect(r.level).not.toBe('high');
  });
});

describe('defect 7: names', () => {
  it.each([
    ['5NA 84.5', 'sna', 84.5], ['SN8 79.0', 'snb', 79], ['lMPA 97.0', 'impa', 97],
    ['ML-NSL 34.5', 'snmp', 34.5], ['OK1-NSL 112.6', 'u1sn', 112.6], ['Interincisalwinkel 121.9', 'interincisal', 121.9], ['Nasolabialwinkel 98.0', 'nla', 98],
    ['Ángulo nasolabial 96.0', 'nla', 96], ['Labio superior - Línea E -1.5', 'eUpper', -1.5],
  ] as [string, CephKey, number][])('%s', (text, key, value) => {
    expect(values(parseCeph(text))).toEqual({ [key]: value });
  });
  it('a garbled name is flagged and never exact', () => {
    const r = get(parseCeph('5NA 84.5'), 'sna')!;
    expect(r.labelMatch).toBe('fuzzy');
    expect(r.flags).toContain('fuzzy-label');
    expect(get(parseCeph('SNA 84.5'), 'sna')!.labelMatch).toBe('exact');
  });
  it('names that are only look-alikes of tracked measurements give nothing', () => {
    expect(values(parseCeph('NL-NSL 8.4\nZ-angle 4.5'))).toEqual({});
  });
  it('overjet and overbite are tracked now, also with a garbled name', () => {
    expect(values(parseCeph('Overjet 4.5\nOverbite 3.0'))).toEqual({ overjet: 4.5, overbite: 3 });
    expect(values(parseCeph('Ovcrjet 4.5'))).toEqual({ overjet: 4.5 });
  });
});

describe('defect 8: elimination uses every norm the widget lists', () => {
  it('the male norm of Co-A (99.8) is dropped as the norm column, the patient value kept', () => {
    expect(get(parseCeph('Co-A 99.8 93.0'), 'coA')!.value).toBe(93);
    // the female norm (91.0) as well
    expect(get(parseCeph('Co-A 91.0 96.5'), 'coA')!.value).toBe(96.5);
  });
});

describe('defect 9: units', () => {
  it('"ANS-Me 67 mm" is the length, not the percentage', () => {
    expect(values(parseCeph('ANS-Me 67 mm'))).toEqual({ lafhMm: 67 });
  });
  it('"ANS-Me 67" with no unit is flagged and the other target is offered', () => {
    const r = get(parseCeph('ANS-Me 67'), 'lafh')!;
    expect(r.flags).toContain('unit-unsure');
    expect(r.altKey).toBe('lafhMm');
  });
  it('"U1-NA 4.0 mm" is the distance, not the angle', () => {
    expect(values(parseCeph('U1-NA 4.0 mm'))).toEqual({ u1naMm: 4 });
    const r = get(parseCeph('U1-NA 4.0'), 'u1na')!;
    expect(r.flags).toContain('unit-unsure');
    expect(r.altKey).toBe('u1naMm');
  });
  it('the printed norm settles it ("LAFH 58.9  55.0": 55 is the ratio norm)', () => {
    expect(get(parseCeph('Measurement Value Norm\nLAFH 58.9 55.0'), 'lafh')!.flags).toEqual([]);
  });
});

describe('defect 10: guesses are never "clear"', () => {
  it('column-guess and equals-norm readings are low and flagged', () => {
    for (const text of ['SNA 82.0 84.5', 'SNA 82.0']) {
      const r = get(parseCeph(text), 'sna')!;
      expect(r.level).toBe('low');
      expect(r.confidence).toBeLessThan(50);
      expect(r.flags.length).toBeGreaterThan(0);
    }
  });
  it('nothing read from plain text is verified: the review never pre-ticks it', () => {
    expect(parseCeph('SNA 84.5\nSNB 79.2\nANB 5.3').readings.every((r) => r.verified === 'none')).toBe(true);
  });
});
