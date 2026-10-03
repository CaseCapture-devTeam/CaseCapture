import { describe, expect, it } from 'vitest';
import { CEPH_KEYS, STANDARD_NORM, finish, parseCeph, parseCephRaw, type CephKey, type CephParse } from './cephParse';
import type { OcrLine } from './ocrSession';

const values = (p: CephParse): Partial<Record<CephKey, number>> => Object.fromEntries(p.readings.map((r) => [r.key, r.value]));
const get = (p: CephParse, k: CephKey) => p.readings.find((r) => r.key === k);

describe('standard norms are taken from the widget', () => {
  it('has a norm for every measurement that has one (a few are recorded without a norm)', () => {
    const withoutNorm = ['occSn', 'u1apog', 'sGo', 'nMe'];
    for (const k of CEPH_KEYS) expect(typeof STANDARD_NORM[k], k).toBe(withoutNorm.includes(k) ? 'undefined' : 'number');
    // a norm by sex or age counts by its general norm
    expect(STANDARD_NORM.coA).toBeCloseTo(95.4, 5);
    expect(STANDARD_NORM.sna).toBe(82);
    expect(STANDARD_NORM.snb).toBe(80);
    expect(STANDARD_NORM.fma).toBe(25);
  });
});

describe('report styles', () => {
  it('Dolphin style: header Measurement / Norm / Value / Diff, all measurements', () => {
    const p = parseCeph(`Cephalometric Analysis - Steiner / Tweed
Measurement    Norm    Value    Diff
SNA (°)        82.0    84.5     2.5
SNB (°)        80.0    79.2    -0.8
ANB (°)         2.0     5.3     3.3
Wits (mm)       0.0     3.1     3.1
FMA (FH-MP)    25.0    31.0     6.0
SN-MP          32.0    38.4     6.4
LAFH (ANS-Me/N-Me %)  55.0   58.2   3.2
U1-SN         103.0   111.5     8.5
IMPA (L1-GoMe) 90.0    97.0     7.0
Interincisal  131.0   118.0   -13.0
Nasolabial    102.0    96.0    -6.0
Upper lip to E-line  -4.0   -1.5   2.5
Lower lip to E-line  -2.0    1.0   3.0`);
    expect(values(p)).toEqual({
      sna: 84.5, snb: 79.2, anb: 5.3, wits: 3.1, fma: 31, snmp: 38.4, lafh: 58.2, u1sn: 111.5, impa: 97, interincisal: 118, nla: 96, eUpper: -1.5, eLower: 1,
    });
    expect(p.found).toBe(13);
    expect(get(p, 'sna')!.level).toBe('high');
    expect(get(p, 'anb')!.flags).toEqual([]); // 84.5 - 79.2 = 5.3
  });

  it('OnyxCeph style: Norm, SD, Value, Deviation (four columns)', () => {
    const p = parseCeph(`Parameter   Norm   SD   Value   Deviation
SNA         82.0   3.5   84.5   +2.5
SNB         80.0   3.0   79.2   -0.8
ANB          2.0   2.0    5.3   +3.3
SN/GoGn     32.0   5.0   38.4   +6.4
IMPA        90.0   5.0   97.0   +7.0
U1/SN      103.0   6.0  111.5   +8.5`);
    expect(values(p)).toMatchObject({ sna: 84.5, snb: 79.2, anb: 5.3, snmp: 38.4, impa: 97, u1sn: 111.5 });
    expect(get(p, 'sna')!.confidence).toBeGreaterThanOrEqual(80);
  });

  it('Romexis / Planmeca style: "norm ± sd" then the measured value', () => {
    const p = parseCeph(`SNA  82.0 ± 2.0 °   84.5 °
SNB  80.0 ± 2.0 °   79.2 °
ANB  2.0 ± 2.0 °   5.3 °
MP-SN 32.0 ± 5.0 °  38.4 °
L1-MP 90.0 ± 5.0 °  97.0 °`);
    expect(values(p)).toMatchObject({ sna: 84.5, snb: 79.2, anb: 5.3, snmp: 38.4, impa: 97 });
  });

  it('Vatech EzCeph style: value then norm range', () => {
    const p = parseCeph(`SNA 84.5 (80-84)
SNB 79.2 (78-82)
ANB 5.3 (0-4)
FH-MP 31.0 (22-28)
U1-SN 111.5 (98-108)
Interincisal 118.0 (125-137)`);
    expect(values(p)).toMatchObject({ sna: 84.5, snb: 79.2, anb: 5.3, fma: 31, u1sn: 111.5, interincisal: 118 });
  });

  it('Carestream / NemoCeph style: name, value, norm in words', () => {
    const p = parseCeph(`SNA: 84.5° (Norm 82.0)
SNB: 79.2° (Norm 80.0)
Wits: 3.1 mm (Norm 0)
FMPA: 31° (Norm 25)
UI-SN: 111.5°
UI-LI: 118°
Nasolabial angle: 96°`);
    expect(values(p)).toMatchObject({ sna: 84.5, snb: 79.2, wits: 3.1, fma: 31, u1sn: 111.5, interincisal: 118, nla: 96 });
  });

  it('three columns without any header: norm, value, difference, using arithmetic and range', () => {
    const p = parseCeph(`SNA  82.0  84.5  2.5
SNB  80.0  79.2  -0.8
IMPA 90.0  97.0  7.0
Wits 0.0   3.1   3.1`);
    expect(values(p)).toMatchObject({ sna: 84.5, snb: 79.2, impa: 97, wits: 3.1 });
  });

  it('lists with several names on one line', () => {
    const p = parseCeph('SNA / SNB / ANB   84.5 / 79.2 / 5.3');
    expect(values(p)).toEqual({ sna: 84.5, snb: 79.2, anb: 5.3 });
    const q = parseCeph('SNA 84.5   SNB 79.2   ANB 5.3');
    expect(values(q)).toEqual({ sna: 84.5, snb: 79.2, anb: 5.3 });
  });

  it('E-line block with rows named only Upper lip / Lower lip', () => {
    const p = parseCeph(`Ricketts E-plane
Upper lip   -4.0   -1.5
Lower lip   -2.0    1.0`);
    expect(values(p)).toMatchObject({ eUpper: -1.5, eLower: 1 });
  });
});

describe('synonyms', () => {
  const one = (label: string, value = '33.5') => parseCeph(`${label} ${value}`);
  it.each([
    ['SNA', 'sna', '82.5'], ['S-N-A', 'sna', '82.5'], ['SNA (°)', 'sna', '82.5'], ['S.N.A.', 'sna', '82.5'],
    ['SNB', 'snb', '79.5'], ['S-N-B', 'snb', '79.5'],
    ['ANB', 'anb', '3.0'], ['A-N-B', 'anb', '3.0'],
    ['Wits', 'wits', '-2.5'], ['Wits appraisal', 'wits', '-2.5'], ['AO-BO', 'wits', '-2.5'], ['AO/BO', 'wits', '-2.5'],
    ['FMA', 'fma', '27.0'], ['FH-MP', 'fma', '27.0'], ['FMPA', 'fma', '27.0'], ['Frankfort mandibular plane angle', 'fma', '27.0'],
    ['SN-MP', 'snmp', '34.0'], ['SN-GoGn', 'snmp', '34.0'], ['SN/MP', 'snmp', '34.0'], ['MP-SN', 'snmp', '34.0'], ['SN-GoMe', 'snmp', '34.0'], ['SN/GoGn', 'snmp', '34.0'],
    ['LAFH', 'lafh', '56.0'], ['ANS-Me/N-Me', 'lafh', '56.0'], ['Lower face height', 'lafh', '56.0'],
    ['U1-SN', 'u1sn', '104.0'], ['U1/SN', 'u1sn', '104.0'], ['UI-SN', 'u1sn', '104.0'], ['U1 to SN', 'u1sn', '104.0'], ['SN-U1', 'u1sn', '104.0'],
    ['IMPA', 'impa', '92.0'], ['L1-MP', 'impa', '92.0'], ['IMPA (L1-GoMe)', 'impa', '92.0'], ['LI-MP', 'impa', '92.0'], ['L1 to MP', 'impa', '92.0'],
    ['Interincisal', 'interincisal', '130.0'], ['Interincisal angle', 'interincisal', '130.0'], ['U1-L1', 'interincisal', '130.0'], ['UI-LI', 'interincisal', '130.0'], ['U1/L1', 'interincisal', '130.0'],
    ['Nasolabial', 'nla', '101.0'], ['Nasolabial angle', 'nla', '101.0'], ['NLA', 'nla', '101.0'], ['Cm-Sn-Ls', 'nla', '101.0'],
    ['Upper lip to E-line', 'eUpper', '-3.5'], ['Ls-E', 'eUpper', '-3.5'], ['Ls to E plane', 'eUpper', '-3.5'], ['UL - E-line', 'eUpper', '-3.5'],
    ['Lower lip to E-line', 'eLower', '-1.5'], ['Li-E', 'eLower', '-1.5'], ['Li to E plane', 'eLower', '-1.5'], ['LL - E-line', 'eLower', '-1.5'],
  ] as [string, CephKey, string][])('%s -> %s', (label, key, value) => {
    expect(values(one(label, value))).toEqual({ [key]: Number(value) });
  });
  it('the unit may follow the name', () => {
    expect(values(parseCeph('SNA (°) 84.5'))).toEqual({ sna: 84.5 });
    expect(values(parseCeph('LAFH (%) 56.5'))).toEqual({ lafh: 56.5 });
    expect(values(parseCeph('Wits (mm): -2.5'))).toEqual({ wits: -2.5 });
  });
});

describe('number forms', () => {
  it('decimal commas, unicode minus and Arabic-Indic digits', () => {
    expect(values(parseCeph('SNA 84,5 °\nWits −2,5 mm\nLi-E −1,5 mm\nIMPA ٩٧٫٠'))).toEqual({ sna: 84.5, wits: -2.5, eLower: -1.5, impa: 97 });
  });
  it('en dash minus', () => {
    expect(values(parseCeph('Upper lip to E-line –3.5 mm'))).toEqual({ eUpper: -3.5 });
  });
  it('letters read instead of digits are repaired', () => {
    expect(values(parseCeph('SNA 8O.5\nSNB 79.O\nIMPA 9l.0'))).toEqual({ sna: 80.5, snb: 79, impa: 91 });
  });
  it('a lone value that equals the norm is kept but flagged', () => {
    const r = get(parseCeph('SNA 82.0'), 'sna')!;
    expect(r.value).toBe(82);
    expect(r.flags).toContain('equals-norm');
  });
});

describe('picking the value from several numbers', () => {
  it('prefers the number that is not the standard norm and says it guessed', () => {
    const r = get(parseCeph('SNA 82.0 84.5'), 'sna')!;
    expect(r.value).toBe(84.5);
    expect(r.flags).toContain('column-guess');
    expect(r.confidence).toBeLessThan(get(parseCeph('SNA 84.5'), 'sna')!.confidence);
  });
  it('a "+" number is a difference, not the value', () => {
    expect(get(parseCeph('FMA 31.0 +6.0'), 'fma')!.value).toBe(31);
  });
  it('flags a truly ambiguous row as low', () => {
    const r = get(parseCeph('Interincisal 118 121'), 'interincisal')!;
    expect(r.flags).toContain('ambiguous');
    expect(r.level).toBe('low');
  });
  it('a header says which column holds the measured value, even when the norm equals it', () => {
    const p = parseCeph('Measurement  Norm  Value\nSNA  82.0  82.0\nSNB  80.0  76.5');
    expect(values(p)).toEqual({ sna: 82, snb: 76.5 });
    expect(get(p, 'sna')!.flags).toEqual([]);
  });
  it('the value column order of the header is respected (value first)', () => {
    expect(values(parseCeph('Patient  Norm  Diff\nSNA  84.5  82.0  2.5'))).toEqual({ sna: 84.5 });
  });
  it('a missing difference column does not break the header mapping', () => {
    expect(values(parseCeph('Measure  Norm  SD  Value  Dev\nSNA  82.0  3.5  84.5'))).toEqual({ sna: 84.5 });
  });
});

describe('ANB', () => {
  it('is calculated (for display) from SNA and SNB when not printed', () => {
    const p = parseCeph('SNA 84.5\nSNB 79.5');
    expect(values(p)).toEqual({ sna: 84.5, snb: 79.5 });
    expect(p.derivedAnb).toBe(5);
    expect(p.found).toBe(3);
  });
  it('printed ANB that agrees gains trust', () => {
    const agree = get(parseCeph('SNA 84.5\nSNB 79.5\nANB 5.0'), 'anb')!;
    const alone = get(parseCeph('ANB 5.0'), 'anb')!;
    expect(agree.confidence).toBeGreaterThan(alone.confidence);
    expect(agree.flags).toEqual([]);
  });
  it('printed ANB that disagrees is flagged and trusted less', () => {
    const p = parseCeph('SNA 84.5\nSNB 79.5\nANB 9.0');
    const r = get(p, 'anb')!;
    expect(r.flags).toContain('inconsistent-anb');
    expect(r.confidence).toBeLessThan(get(parseCeph('ANB 9.0'), 'anb')!.confidence);
    expect(p.derivedAnb).toBeUndefined();
  });
});

describe('junk rejection', () => {
  it('numbers outside a believable range are dropped', () => {
    expect(values(parseCeph('SNA 182\nSNB 8.2\nIMPA 9\nFMA 560\nWits 500\nNLA 20'))).toEqual({});
    // a number that only fits once its lost decimal point is put back is repaired (and never called a clear reading)
    expect(get(parseCeph('FMA 140'), 'fma')).toMatchObject({ value: 14, level: 'medium' });
  });
  it('a value in the wrong unit is dropped', () => {
    expect(values(parseCeph('SNA 84.5 mm\nWits 3 °'))).toEqual({});
  });
  it('names inside other words do not match', () => {
    expect(values(parseCeph('SNAP 90\nSNBX 80\nFEMA 25\nMANBA 3\nGLANB 4'))).toEqual({});
  });
  it('lines without numbers, headings and patient lines give nothing', () => {
    expect(parseCeph('Cephalometric analysis\nPatient: Ahmed Ali   Date: 12/03/2025\nSNA\nSNB').readings).toEqual([]);
    expect(parseCeph('').found).toBe(0);
    expect(parseCeph('~~ ,, ;; ||').readings).toEqual([]);
  });
  it('the patient header date and age are not taken for a measurement', () => {
    expect(parseCeph('Patient: Ahmed Ali  Age: 14  12/03/2025\nSNA 84.5').readings.map((r) => r.value)).toEqual([84.5]);
  });
  it('other analyses on the same sheet (U1-NA) are not U1-SN', () => {
    expect(values(parseCeph('U1-NA 22.0 °   4.0 mm\nL1-NB 25.0 ° 4.0 mm'))).toEqual({ u1na: 22, u1naMm: 4, l1nb: 25, l1nbMm: 4 });
  });
});

describe('Arabic interface around English report text', () => {
  it('reads values from lines inside an Arabic page', () => {
    const p = parseCeph(`تقرير التحليل السيفالومتري
المريض: أحمد علي   العمر: ١٤ سنة
القياس   المعدل   القيمة   الفرق
SNA   82.0   84.5   2.5
SNB   80.0   79.2   -0.8
ANB   2.0   5.3   3.3
ملاحظات: زاوية عالية`);
    expect(values(p)).toEqual({ sna: 84.5, snb: 79.2, anb: 5.3 });
  });
  it('Arabic-Indic digits in the values', () => {
    expect(values(parseCeph('SNA ٨٤٫٥\nSNB ٧٩٫٢'))).toEqual({ sna: 84.5, snb: 79.2 });
  });
});

describe('reader confidence and merging passes', () => {
  const line = (text: string, c: number): OcrLine => ({ text, confidence: c, words: text.split(' ').map((w) => ({ text: w, confidence: c })) });
  it('lower reader confidence gives lower value confidence and a level', () => {
    const hi = get(parseCeph([line('SNA 84.5', 95)]), 'sna')!;
    const lo = get(parseCeph([line('SNA 84.5', 40)]), 'sna')!;
    expect(hi.confidence).toBeGreaterThan(lo.confidence);
    expect(hi.level).toBe('high');
    expect(lo.level).not.toBe('high');
  });
  it('across passes the best reading per measurement wins and agreement adds trust', () => {
    const a = parseCephRaw([line('SNA 84.5', 70), line('SNB 79.2', 90)]);
    const b = parseCephRaw([line('SNA 94.5', 80)]);
    const c = parseCephRaw([line('SNA 84.5', 70)]);
    const merged = finish([...a, ...b, ...c]);
    expect(get(merged, 'sna')!.value).toBe(84.5); // two weak agreeing reads beat one strong outlier
    expect(get(merged, 'snb')!.value).toBe(79.2);
    const solo = finish([...a, ...b]);
    expect(get(solo, 'sna')!.value).toBe(94.5);
  });
  it('words with their own confidences are used', () => {
    const l: OcrLine = { text: 'SNA 84.5', confidence: 80, words: [{ text: 'SNA', confidence: 99 }, { text: '84.5', confidence: 30 }] };
    expect(get(parseCeph([l]), 'sna')!.confidence).toBeLessThan(get(parseCeph('SNA 84.5'), 'sna')!.confidence);
  });
});

describe('numbers on the line below the name', () => {
  it('reads cells that came out as separate lines', () => {
    const p = parseCeph('SNA\n84.5\nSNB\n79.2');
    expect(values(p)).toEqual({ sna: 84.5, snb: 79.2 });
  });
});
