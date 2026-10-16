import { describe, expect, it } from 'vitest';
import type { CephKey, CephReading } from './model';
import { crossCheckAnb, parsePageWords, reconcile, resolveUnitFor } from './page';
import { buildTable } from './table';
import { tableWords, w, type TableSpec } from './testkit';

const read = (spec: TableSpec, source: 'ocr' | 'pdf-text' = 'ocr', extra: ReturnType<typeof w>[] = []) =>
  parsePageWords({ words: [...tableWords(spec), ...extra], source, width: 1200, height: 1000 });
const byKey = (p: ReturnType<typeof read>) => Object.fromEntries(p.readings.map((r) => [r.key, r])) as Partial<Record<CephKey, CephReading>>;
const values = (p: ReturnType<typeof read>) => Object.fromEntries(p.readings.map((r) => [r.key, r.value]));

/** Dolphin: Measurement | Value | Norm | Std Dev | Dev Norm (a z-score) and group heading rows. */
const dolphin = (overrides: Partial<TableSpec> = {}): TableSpec => ({
  header: [['Measurement', 40], ['Value', 480], ['Norm', 660], ['Std Dev', 800], ['Dev Norm', 920]],
  colX: [480, 660, 800, 920],
  rows: [
    { group: 'Maxilla to Cranial Base' },
    { label: 'SNA', cells: ['84.3°', '82.0', '2.0', '1.1'] },
    { group: 'Mandible to Cranial Base' },
    { label: 'SNB', cells: ['79.0°', '80.0', '2.0', '-0.5'] },
    { label: 'Mand. Plane to SN', cells: ['36.5°', '32.0', '5.0', '0.9'] },
    { group: 'Maxilla to Mandible' },
    { label: 'ANB', cells: ['5.3°', '2.0', '2.0', '1.6'] },
    { label: 'Wits Appraisal', cells: ['2.5', '0.0', '2.0', '1.3'] },
    { label: 'MP to FH', cells: [null, '25.0', '4.5', null] }, // the value cell is empty on the report
    { label: 'U1 to SN', cells: ['108.4°', '103.0', '6.0', '0.9'] },
  ],
  ...overrides,
});

describe('positional table model', () => {
  it('Dolphin: header words bind to columns by position; group headings and an empty value cell give nothing', () => {
    const p = read(dolphin());
    expect(values(p)).toEqual({ sna: 84.3, snb: 79, snmp: 36.5, anb: 5.3, wits: 2.5, u1sn: 108.4 });
    // defect 1: the empty value cell of "MP to FH" never turns the NORM (25.0) into the patient's value
    expect(p.readings.find((r) => r.key === 'fma')).toBeUndefined();
    const t = buildTable(tableWords(dolphin()));
    expect(t.columns.map((c) => c.role)).toEqual(['value', 'norm', 'sd', 'dev']);
    expect(t.columns.every((c) => c.roleFrom === 'header')).toBe(true);
    expect(t.profile?.id).toBe('dolphin');
  });

  it('defect 1: with a header "Norm Value Diff" and an unread value cell, the norm is NOT returned as the value', () => {
    const p = read({
      header: [['Measurement', 40], ['Norm', 300], ['Value', 420], ['Diff', 540]],
      colX: [300, 420, 540],
      rows: [
        { label: 'SNA', cells: ['82.0', '84.5', '2.5'] },
        { label: 'SNB', cells: ['80.0', null, '-0.8'] },
        { label: 'ANB', cells: ['2.0', '5.3', '3.3'] },
        { label: 'IMPA', cells: ['90.0', '97.0', '7.0'] },
      ],
    });
    expect(values(p)).toEqual({ sna: 84.5, anb: 5.3, impa: 97 });
  });

  it('defect 2: the header holds for the whole table (not for 30 rows) and a row with more numbers than header roles still reads', () => {
    const rows: TableSpec['rows'] = [];
    for (let i = 0; i < 40; i++) rows.push({ label: i % 2 ? 'NL-NSL' : 'Z-angle', cells: ['3.2', '2.5', '0.7'] });
    rows.push({ label: 'SNA', cells: ['84.5', '82.0', '2.5', '9.9'] }); // an extra, unnamed column
    rows.push({ label: 'SNB', cells: ['79.2', '80.0', '-0.8', '9.9'] });
    rows.push({ label: 'ANB', cells: ['5.3', '2.0', '3.3', '9.9'] });
    const p = read({ header: [['Measurement', 40], ['Value', 300], ['Norm', 420], ['Diff', 540]], colX: [300, 420, 540, 660], rows });
    expect(values(p)).toEqual({ sna: 84.5, snb: 79.2, anb: 5.3 });
  });

  it('a new header further down replaces the first one (the column order changes)', () => {
    const rows: TableSpec['rows'] = [
      { label: 'SNA', cells: ['84.5', '82.0', '2.5'] },
      { label: 'SNB', cells: ['79.2', '80.0', '-0.8'] },
      { label: 'ANB', cells: ['5.3', '2.0', '3.3'] },
    ];
    const first = tableWords({ header: [['Measurement', 40], ['Value', 300], ['Norm', 420], ['Diff', 540]], colX: [300, 420, 540], rows, top: 100 });
    const second = tableWords({ header: [['Measurement', 40], ['Norm', 300], ['Value', 420], ['Diff', 540]], colX: [300, 420, 540], rows: [
      { label: 'IMPA', cells: ['90.0', '97.0', '7.0'] },
      { label: 'FMA', cells: ['25.0', '31.0', '6.0'] },
      { label: 'LAFH', cells: ['55.0', '58.2', '3.2'] },
    ], top: 400 });
    const p = parsePageWords({ words: [...first, ...second], source: 'ocr', width: 1200, height: 800 });
    expect(values(p)).toEqual({ sna: 84.5, snb: 79.2, anb: 5.3, impa: 97, fma: 31, lafh: 58.2 });
  });

  it('overjet and overbite are kept, from a Dolphin-like table (group heading, value first) and a WebCeph-like one (mean then result)', () => {
    const d = read(
      dolphin({
        rows: [
          { label: 'SNA', cells: ['84.3°', '82.0', '2.0', '1.1'] },
          { group: 'Dental' },
          { label: 'Overjet', cells: ['4.5', '2.5', '2.5', '0.8'] },
          { label: 'Overbite', cells: ['-1.5', '2.5', '2.5', '-1.6'] },
        ],
      }),
    );
    expect(values(d)).toEqual({ sna: 84.3, overjet: 4.5, overbite: -1.5 });
    expect(byKey(d).overjet).toMatchObject({ unit: 'mm', labelMatch: 'exact' });
    const wc = read({
      header: [['Measurement', 40], ['Mean ± SD', 520], ['Result', 740]],
      colX: [520, 740],
      rows: [
        { label: 'SNA', cells: ['82.0', '80.4'] },
        { label: 'Overjet', cells: ['2.5', '6.1'] },
        { label: 'Overbite', cells: ['2.5', '3.0'] },
      ],
    });
    expect(values(wc)).toEqual({ sna: 80.4, overjet: 6.1, overbite: 3 });
  });

  it('WebCeph: "Mean ± SD" then "Result"; the garbled norm column does not matter', () => {
    const p = read({
      header: [['Measurement', 40], ['Mean ± SD', 520], ['Result', 740], ['Severity / meaning', 870]],
      colX: [520, 740],
      rows: [
        { label: 'SNA', cells: ['82.0', '80.4'] },
        { label: 'SNB', cells: ['£35', '77.8'] },
        { label: 'ANB', cells: ['20+', '2.6'] },
        { label: 'Wits appraisal', cells: ['00+25', null] },
        { label: 'FMA (MP-FH)', cells: ['25.0', '28.5'] },
        { label: 'Upper incisor inclination (SN)', cells: ['103.0', '99.2'] },
      ],
    });
    expect(values(p)).toEqual({ sna: 80.4, snb: 77.8, anb: 2.6, fma: 28.5, u1sn: 99.2 });
    expect(crossCheckAnb(p.readings).find((r) => r.key === 'sna')!.verified).toBe('arith'); // SNA - SNB = ANB across the three rows
  });

  it('OnyxCeph in German: Soll / Ist / Abweichung with decimal commas; lost decimal points are repaired by the row arithmetic', () => {
    const p = read({
      header: [['Messwert', 40], ['Soll', 480], ['Ist', 630], ['Abweichung', 780]],
      colX: [480, 630, 780],
      rows: [
        { group: 'Skelett - Wert in Grad' },
        { label: 'SNA', cells: ['82,0', '79,5', '-2,5'] },
        { label: 'SNB', cells: ['80,0', '76,2', '-3,8'] },
        { label: 'ANB', cells: ['2,0', '33', '+13'] }, // 3,3 and +1,3 lost their commas
        { label: 'ML-NSL', cells: ['32,0', '34,5', '+2,5'] },
        { label: 'Interincisalwinkel', cells: ['1310', '1219', '9.1'] },
      ],
    });
    expect(values(p)).toMatchObject({ sna: 79.5, snb: 76.2, anb: 3.3, snmp: 34.5, interincisal: 121.9 });
    expect(byKey(p).anb!.verified).toBe('arith');
    expect(byKey(p).interincisal!.verified).toBe('arith');
  });

  it('defect 4/lost minus: an unsigned number in a column that prints plus signs is a negative that lost its minus (Wits 0 / 25)', () => {
    const p = read({
      header: [['Messwert', 40], ['Soll', 480], ['Ist', 630], ['Abweichung', 780]],
      colX: [480, 630, 780],
      rows: [
        { label: 'SNA', cells: ['82,0', '79,5', '-2,5'] },
        { label: 'SNB', cells: ['80,0', '76,2', '-3,8'] },
        { label: 'ANB', cells: ['2,0', '3,3', '+1,3'] },
        { label: 'ML-NSL', cells: ['32,0', '34,5', '+2,5'] },
        { label: 'Wits', cells: ['0,0', '2,5', '25'] },
      ],
    });
    expect(byKey(p).wits!.value).toBe(-2.5);
  });

  it('NemoCeph in Spanish: Valor / Norma / Desv.', () => {
    const p = read({
      header: [['Medida', 40], ['Valor', 400], ['Norma', 540], ['Desv.', 680]],
      colX: [400, 540, 680],
      rows: [
        { label: 'SNA', cells: ['84.5', '82.0', '2.5'] },
        { label: 'SNB', cells: ['79.2', '80.0', '-0.8'] },
        { label: 'Ángulo nasolabial', cells: ['96.0', '102.0', '-6.0'] },
        { label: 'Labio superior - Línea E', cells: ['-1.5', '-4.0', '2.5'] },
      ],
    });
    expect(values(p)).toEqual({ sna: 84.5, snb: 79.2, nla: 96, eUpper: -1.5 });
    expect(buildTable(tableWords({ header: [['Medida', 40], ['Valor', 400], ['Norma', 540], ['Desv.', 680]], colX: [400, 540, 680], rows: [{ label: 'SNA', cells: ['84.5', '82.0', '2.5'] }] })).profile?.id).toBe('nemoceph');
  });

  it('Romexis / Vatech style: Value Mean SD with a picture column whose noise is not read as numbers', () => {
    const noise = [w('2', 770, 100), w('+2', 1050, 100), w('ll', 800, 140), w('|', 850, 180), w('l', 900, 220), w('4', 1000, 260)];
    const p = read(
      {
        header: [['Parameter', 40], ['Value', 410], ['Mean', 530], ['SD', 650]],
        colX: [410, 530, 650],
        rows: [
          { label: 'SNA', cells: ['86.1', '82.0', '3.0'] },
          { label: 'SNB', cells: ['83.4', '80.0', '3.0'] },
          { label: 'ANB', cells: ['2.7', '2.0', '2.0'] },
          { label: 'Wits appraisal', cells: [null, '0.0', '2.0'] },
          { label: 'LAFH', cells: ['58.9', '55.0', '3.0'] },
        ],
      },
      'ocr',
      noise,
    );
    expect(values(p)).toMatchObject({ sna: 86.1, snb: 83.4, anb: 2.7, lafh: 58.9 });
    expect(p.readings.find((r) => r.key === 'wits')).toBeUndefined();
    // the norm printed next to LAFH (55) says it is the ratio, not the length in millimetres
    expect(byKey(p).lafh!.flags).toEqual([]);
  });

  it('a number split by the reader ("84" ".5") is one cell', () => {
    const p = read({
      header: [['Measurement', 40], ['Value', 300], ['Norm', 420]],
      colX: [300, 420],
      rows: [
        { label: 'SNA', cells: ['84', '82.0'] },
        { label: 'SNB', cells: ['79.2', '80.0'] },
        { label: 'ANB', cells: ['5.3', '2.0'] },
      ],
    }, 'ocr', [w('.5', 300 + 2 * 11 + 3, 100 + 40)]);
    expect(values(p)).toMatchObject({ sna: 84.5, snb: 79.2 });
  });

  it('no header at all: the columns are told apart by what is in them (norm 82.0 / value / difference)', () => {
    const p = read({
      colX: [300, 420, 540],
      rows: [
        { label: 'SNA', cells: ['82.0', '84.5', '2.5'] },
        { label: 'SNB', cells: ['80.0', '79.2', '-0.8'] },
        { label: 'ANB', cells: ['2.0', '5.3', '3.3'] },
        { label: 'IMPA', cells: ['90.0', '97.0', '7.0'] },
        { label: 'Wits', cells: ['0.0', '3.1', '3.1'] },
      ],
    });
    expect(values(p)).toEqual({ sna: 84.5, snb: 79.2, anb: 5.3, impa: 97, wits: 3.1 });
    expect(p.readings.every((r) => !r.flags.includes('column-guess'))).toBe(true);
    expect(buildTable(tableWords({ colX: [300, 420, 540], rows: [{ label: 'SNA', cells: ['82.0', '84.5', '2.5'] }, { label: 'SNB', cells: ['80.0', '79.2', '-0.8'] }, { label: 'ANB', cells: ['2.0', '5.3', '3.3'] }] })).columns.map((c) => c.role)).toEqual(['norm', 'value', 'dev']);
  });

  it('a header that names only some columns: the rest are classified', () => {
    const p = read({
      header: [['Measurement', 40], ['Std Dev', 540]],
      colX: [300, 420, 540],
      rows: [
        { label: 'SNA', cells: ['82.0', '84.5', '2.0'] },
        { label: 'SNB', cells: ['80.0', '79.2', '2.0'] },
        { label: 'IMPA', cells: ['90.0', '97.0', '5.0'] },
        { label: 'FMA', cells: ['25.0', '31.0', '4.0'] },
      ],
    });
    expect(values(p)).toEqual({ sna: 84.5, snb: 79.2, impa: 97, fma: 31 });
  });

  it('a table whose columns cannot be told apart reads as a guess: flagged column-guess', () => {
    // two columns of unremarkable numbers, no header: value or norm cannot be decided
    const p = read({
      colX: [300, 420],
      rows: [
        { label: 'SNA', cells: ['83.1', '84.7'] },
        { label: 'SNB', cells: ['78.4', '79.2'] },
        { label: 'IMPA', cells: ['93.1', '92.6'] },
        { label: 'FMA', cells: ['28.3', '29.1'] },
      ],
    });
    expect(p.readings.length).toBeGreaterThan(0);
    expect(p.readings.every((r) => r.flags.includes('column-guess') && r.verified === 'none')).toBe(true);
  });

  it('defect 7: garbled names are matched by resemblance, flagged and never exact', () => {
    const p = read({
      header: [['Measurement', 40], ['Value', 300], ['Norm', 420]],
      colX: [300, 420],
      rows: [
        { label: 'SN8', cells: ['79.0', '80.0'] },
        { label: '5NA', cells: ['84.3', '82.0'] },
        { label: 'ANB', cells: ['5.3', '2.0'] },
      ],
    });
    expect(byKey(p).snb).toMatchObject({ value: 79, labelMatch: 'fuzzy' });
    expect(byKey(p).snb!.flags).toContain('fuzzy-label');
    expect(byKey(p).sna!.labelMatch).toBe('fuzzy');
    expect(byKey(p).anb!.labelMatch).toBe('exact');
  });

  it('defect 8: the norm column is found by the norms the widget lists, from any of its sources', () => {
    // male and female norms of Co-A (99.8 / 91.0) and the general one (95.4) all count
    const p = read({
      colX: [300, 420],
      rows: [
        { label: 'Co-A', cells: ['93.0', '99.8'] },
        { label: 'Co-Gn', cells: ['121.0', '134.3'] },
        { label: 'SNA', cells: ['84.5', '82.0'] },
        { label: 'SNB', cells: ['79.2', '80.0'] },
      ],
    });
    expect(values(p)).toEqual({ coA: 93, coGn: 121, sna: 84.5, snb: 79.2 });
  });
});

describe('units (defect 9)', () => {
  it('a printed unit decides', () => {
    expect(resolveUnitFor('lafh', { unit: 'mm', label: 'ANS-Me', value: 67 }).key).toBe('lafhMm');
    expect(resolveUnitFor('u1na', { unit: 'mm', label: 'U1-NA', value: 4 }).key).toBe('u1naMm');
    expect(resolveUnitFor('lafh', { unit: '%', label: 'ANS-Me', value: 57 }).key).toBe('lafh');
    expect(resolveUnitFor('sna', { unit: 'mm', label: 'SNA', value: 84 }).drop).toBe(true);
  });
  it('the words of the label decide next', () => {
    expect(resolveUnitFor('lafh', { label: 'ANS-Me (mm)', value: 67 }).key).toBe('lafhMm');
    expect(resolveUnitFor('lafh', { label: 'LAFH (ANS-Me / N-Me)', value: 57 }).key).toBe('lafh');
    expect(resolveUnitFor('u1na', { label: 'U1-NA distance', value: 4 }).key).toBe('u1naMm');
  });
  it('then the norm printed on the row', () => {
    expect(resolveUnitFor('lafh', { label: 'LAFH', norm: 55, value: 58.9 }).key).toBe('lafh');
    expect(resolveUnitFor('lafh', { label: 'ANS-Me', norm: 66.7, value: 67 }).key).toBe('lafhMm');
  });
  it('then the range of the value; when both fit and nothing else says, it is flagged with the other target offered', () => {
    expect(resolveUnitFor('lafh', { label: 'ANS-Me', value: 82 }).key).toBe('lafhMm');
    const r = resolveUnitFor('u1na', { label: 'U1-NA', value: 4 });
    expect(r.unitUnsure).toBe('u1naMm');
  });
  it('on a page: "ANS-Me 67" with no unit and no norm is flagged unit-unsure and offers the other target', () => {
    const p = read({
      header: [['Measurement', 40], ['Value', 300]],
      colX: [300],
      rows: [
        { label: 'SNA', cells: ['84.5'] },
        { label: 'ANS-Me', cells: ['67.0'] },
        { label: 'SNB', cells: ['79.2'] },
      ],
    });
    expect(byKey(p).lafh).toMatchObject({ value: 67, altKey: 'lafhMm' });
    expect(byKey(p).lafh!.flags).toContain('unit-unsure');
  });
});

describe('arithmetic, the second reading, text layers', () => {
  const dolphinWithBrokenDecimals = () =>
    read({
      header: [['Measurement', 40], ['Value', 480], ['Norm', 660], ['Std Dev', 800], ['Dev Norm', 920]],
      colX: [480, 660, 800, 920],
      rows: [
        { label: 'SNA', cells: ['843°', '82.0', '2.0', '1.1'] },
        { label: 'ANB', cells: ['53°', '2.0', '2.0', '1.6'] },
        { label: 'Interincisal Angle (U1-L1)', cells: ['1246°', '131.0', '6.0', '-1.1'] },
        { label: 'Mand. Plane to SN', cells: ['36.5°', '32.0', '5.0', '0.9'] },
      ],
    });

  it('a lost decimal point is repaired by the range and verified by the arithmetic of the row (z-score form)', () => {
    const p = dolphinWithBrokenDecimals();
    expect(values(p)).toEqual({ sna: 84.3, anb: 5.3, interincisal: 124.6, snmp: 36.5 });
    expect(p.readings.every((r) => r.verified === 'arith')).toBe(true);
  });

  it('a value that cannot be checked stays unverified until a second reading agrees', () => {
    const p = read({ header: [['Measurement', 40], ['Result', 300]], colX: [300], rows: [{ label: 'SNA', cells: ['84.5'] }, { label: 'IMPA', cells: ['97.0'] }, { label: 'FMA', cells: ['31.0'] }] });
    expect(p.readings.map((r) => r.verified)).toEqual(['none', 'none', 'none']);
    const after = reconcile(p.readings, p.probes, [84.5, 97, 31]);
    expect(after.map((r) => r.verified)).toEqual(['two-reads', 'two-reads', 'two-reads']);
  });

  it('a second reading that disagrees keeps both and flags the row', () => {
    const p = read({ header: [['Measurement', 40], ['Result', 300]], colX: [300], rows: [{ label: 'SNA', cells: ['84.5'] }, { label: 'IMPA', cells: ['97.0'] }, { label: 'FMA', cells: ['31.0'] }] });
    const after = reconcile(p.readings, p.probes, [84.5, 91, null]);
    expect(after[1]).toMatchObject({ value: 97, verified: 'none', alternatives: [91] });
    expect(after[1].flags).toContain('reread-mismatch');
    expect(after[2].verified).toBe('none'); // no second reading: stays unverified
  });

  it('two readings that agree on a POSITIVE value of a measurement that can be negative do not prove the sign', () => {
    const p = read({ header: [['Measurement', 40], ['Result', 300]], colX: [300], rows: [{ label: 'Wits', cells: ['2.5'] }, { label: 'SNA', cells: ['84.5'] }, { label: 'IMPA', cells: ['97.0'] }] });
    const after = reconcile(p.readings, p.probes, [2.5, 84.5, 97]);
    expect(after[0].verified).toBe('none');
    expect(after[0].flags).toContain('sign-unsure');
    expect(after[0].alternatives).toEqual([-2.5]);
    expect(after[1].verified).toBe('two-reads');
  });

  it('ANB = SNA - SNB across rows verifies the three; a printed ANB that does not fit is flagged', () => {
    const fit = crossCheckAnb(read({ header: [['Measurement', 40], ['Result', 300]], colX: [300], rows: [{ label: 'SNA', cells: ['84.5'] }, { label: 'SNB', cells: ['79.2'] }, { label: 'ANB', cells: ['5.3'] }] }).readings);
    expect(fit.map((r) => r.verified)).toEqual(['arith', 'arith', 'arith']);
    const off = crossCheckAnb(read({ header: [['Measurement', 40], ['Result', 300]], colX: [300], rows: [{ label: 'SNA', cells: ['84.5'] }, { label: 'SNB', cells: ['79.2'] }, { label: 'ANB', cells: ['9.3'] }] }).readings);
    expect(off.find((r) => r.key === 'anb')!.flags).toContain('inconsistent-anb');
    expect(off.every((r) => r.verified === 'none')).toBe(true);
  });

  it('a PDF text layer is exact: no engine, no repairs, verified as exact text', () => {
    const p = read(dolphin(), 'pdf-text');
    expect(p.readings.every((r) => r.verified === 'exact-text')).toBe(true);
    expect(values(p)).toEqual({ sna: 84.3, snb: 79, snmp: 36.5, anb: 5.3, wits: 2.5, u1sn: 108.4 });
  });

  it('a row box and a value cell box are given for the strip', () => {
    const r = read(dolphin()).readings[0];
    expect(r.box!.w).toBeGreaterThan(r.cell!.w);
    expect(r.cell!.x).toBeGreaterThan(400);
  });
});
