import { describe, expect, it } from 'vitest';
import type { DeckContext } from '@/features/export/context';
import { WIDGET_DEFS } from '../defs';
import { readContextFor } from '../registry';
import { interpret, toTable } from '../schema';
import { widgetPages, widgetSlides } from '../slides';
import {
  ABO_2016,
  COMPLEXITY_SCHEMA,
  DI_DISCLAIMER,
  anbPoints,
  anteriorCrossbiteCount,
  complexityReview,
  crowdingPoints,
  impaPoints,
  molarSidePoints,
  overbitePoints,
  overjetPoints,
  snmpPoints,
} from './caseComplexity.tool';

const NOW = new Date('2026-10-03T12:00:00Z');
const caseWith = (widgets: Record<string, unknown>) => ({ patient: { name: '', cc: '', fileNo: '', dob: '', gender: '', age: '' }, widgets }) as never;
const read = (own: Record<string, unknown>, widgets: Record<string, unknown>) => interpret(COMPLEXITY_SCHEMA, own, readContextFor(caseWith(widgets), NOW));

describe('the ABO-style points, each threshold on both sides', () => {
  it('overjet: edge to edge 1; 1 to 3 mm none; over 3 to 5 two; over 5 to 7 three; over 7 to 9 four; over 9 five', () => {
    const rows: [number, number][] = [[0, 1], [0.5, 1], [0.99, 1], [1, 0], [3, 0], [3.1, 2], [5, 2], [5.1, 3], [7, 3], [7.1, 4], [9, 4], [9.1, 5], [15, 5]];
    for (const [oj, pts] of rows) expect(overjetPoints(oj, 0), `overjet ${oj}`).toBe(pts);
  });

  it('negative overjet: a point per whole millimetre (a part counts as a whole one) for each anterior tooth in crossbite', () => {
    expect(overjetPoints(-0.5, 1)).toBe(1);
    expect(overjetPoints(-1, 1)).toBe(1);
    expect(overjetPoints(-1.5, 1)).toBe(2);
    expect(overjetPoints(-2, 2)).toBe(4);
    expect(overjetPoints(-1, 4)).toBe(4);
    // no tooth to count: not guessed
    expect(overjetPoints(-2, 0)).toBeUndefined();
  });

  it('overbite: up to 3 mm none; over 3 to 5 two; over 5 to 7 three; palatal contact five', () => {
    const rows: [number, number][] = [[-2, 0], [0, 0], [3, 0], [3.1, 2], [5, 2], [5.1, 3], [7, 3], [9, 3]];
    for (const [ob, pts] of rows) expect(overbitePoints(ob, false), `overbite ${ob}`).toBe(pts);
    for (const ob of [0, 2, 4, 6, 9]) expect(overbitePoints(ob, true)).toBe(5);
  });

  it('crowding of the more crowded arch: under 1 none; 1 to 3 one; over 3 to 5 two; over 5 to 7 four; over 7 seven', () => {
    const rows: [number, number][] = [[0, 0], [0.9, 0], [1, 1], [3, 1], [3.1, 2], [5, 2], [5.1, 4], [7, 4], [7.1, 7], [14, 7]];
    for (const [c, pts] of rows) expect(crowdingPoints(c, -3), `crowding ${c}`).toBe(pts);
    expect(crowdingPoints(-2, -4)).toBe(0); // spacing is not crowding
    expect(crowdingPoints(2, 6)).toBe(4); // the lower arch is the worse one
    expect(crowdingPoints(6, 2)).toBe(4);
  });

  it('molar relationship: Class I none, end-on (half unit) two, a full class four, per side', () => {
    expect(['I', 'II-half', 'III-half', 'II', 'III', undefined, 'nonsense'].map((c) => molarSidePoints(c))).toEqual([0, 2, 2, 4, 4, undefined, undefined]);
  });

  it('ANB: 6° or more, or −2° or less, is four points and one more for each whole degree beyond', () => {
    const rows: [number, number][] = [[-1.9, 0], [0, 0], [2, 0], [5.9, 0], [6, 4], [6.9, 4], [7, 5], [8.5, 6], [10, 8], [-2, 4], [-2.9, 4], [-3, 5], [-5, 7]];
    for (const [anb, pts] of rows) expect(anbPoints(anb), `ANB ${anb}`).toBe(pts);
  });

  it('SN–MP: 38° or more is two points and two for each whole degree beyond; 26° or less is one point and one for each whole degree below', () => {
    const rows: [number, number][] = [[26.1, 0], [30, 0], [37.9, 0], [38, 2], [38.9, 2], [39, 4], [41, 8], [26, 1], [25.5, 1], [25, 2], [20, 7]];
    for (const [v, pts] of rows) expect(snmpPoints(v), `SN–MP ${v}`).toBe(pts);
  });

  it('IMPA: 99° or more is one point and one for each whole degree beyond', () => {
    const rows: [number, number][] = [[90, 0], [98.9, 0], [99, 1], [99.9, 1], [100, 2], [105, 7]];
    for (const [v, pts] of rows) expect(impaPoints(v), `IMPA ${v}`).toBe(pts);
  });

  it('counts the permanent anterior teeth of the crossbite list', () => {
    expect(anteriorCrossbiteCount(['11', '21', '16', '26'])).toBe(2);
    expect(anteriorCrossbiteCount(['13', '43'])).toBe(2);
    expect(anteriorCrossbiteCount(['14', '24'])).toBe(0);
    expect(anteriorCrossbiteCount(['51', '61'])).toBe(0); // primary teeth
    expect(anteriorCrossbiteCount(undefined)).toBe(0);
  });
});

describe('the total, worked out from the other records of the case', () => {
  const ortho = { overjet: 6, overbite: 4, crowdingU: 3, crowdingL: 6, molarR: 'II', molarL: 'II-half' };
  const ceph = { sna: 86, snb: 78, snmp: 40, impa: 102 };

  it('each part reads the other tool and works out its points', () => {
    const r = read({}, { orthoAnalysis: ortho, ceph });
    const pts = (k: string) => r.fields[k].value;
    expect(pts('ojPts')).toBe(3); // 6 mm
    expect(pts('obPts')).toBe(2); // 4 mm
    expect(pts('crowdPts')).toBe(4); // the lower arch, 6 mm
    expect(pts('occPts')).toBe(6); // 4 + 2
    expect(pts('anbPts')).toBe(6); // ANB 8 = SNA - SNB (calculated in the ceph record): 4 + 2
    expect(pts('snmpPts')).toBe(6); // 40°: 2 + 2 × 2
    expect(pts('impaPts')).toBe(4); // 102°: 1 + 3
    expect(r.fields.counted.value).toBe(7);
    expect(r.fields.total.value).toBe(31);
  });

  it('the points the dentist counts by hand are added', () => {
    const r = read({ openBitePts: 3, crossbitePts: 2, otherPts: 4 }, { orthoAnalysis: ortho, ceph });
    expect(r.fields.total.value).toBe(31 + 9);
    expect(r.fields.counted.value).toBe(7); // only the parts worked out from the other records
  });

  it('palatal contact makes the overbite five points', () => {
    expect(read({ impinging: 'yes' }, { orthoAnalysis: ortho, ceph }).fields.obPts.value).toBe(5);
    expect(read({ impinging: 'no' }, { orthoAnalysis: ortho, ceph }).fields.obPts.value).toBe(2);
  });

  it('a negative overjet counts the anterior teeth in crossbite from the orthodontic analysis', () => {
    const base = { ...ortho, overjet: -2 };
    expect(read({}, { orthoAnalysis: { ...base, crossbite: ['11', '21', '16'] }, ceph }).fields.ojPts.value).toBe(4); // 2 mm × 2 teeth
    const none = read({}, { orthoAnalysis: base, ceph });
    expect(none.fields.ojPts.filled).toBe(false);
    expect(none.fields.counted.value).toBe(6);
  });

  it('a part whose record is missing is named and left out; nothing is guessed', () => {
    const r = read({}, { orthoAnalysis: { overjet: 6, overbite: 4, molarR: 'I' } });
    expect(r.fields.ojPts.value).toBe(3);
    expect(r.fields.crowdPts).toMatchObject({ filled: false });
    expect(r.fields.crowdPts.missing?.map((m) => m.en)).toEqual(['Upper crowding (orthodontic analysis)', 'Lower crowding (orthodontic analysis)']);
    expect(r.fields.occPts.missing?.map((m) => m.en)).toEqual(['Molar relationship, left (orthodontic analysis)']);
    expect(r.fields.anbPts.missing?.map((m) => m.en)).toEqual(['ANB (cephalometric analysis, or typed below)']);
    expect(r.fields.snmpPts.missing?.map((m) => m.en)).toEqual(['SN–MP (cephalometric analysis, or typed below)']);
    expect(r.fields.counted.value).toBe(2);
    expect(r.fields.total.value).toBe(5); // 3 + 2
  });

  it('a specialty with no cephalometric analysis (the aligner one) types ANB, SN–MP and IMPA directly; the analysis wins when it has a value', () => {
    const own = { anbTyped: 7, snmpTyped: 40, impaTyped: 101 };
    const r = read(own, { orthoAnalysis: { overjet: 6, overbite: 4, molarR: 'I', molarL: 'I', crowdingU: 0, crowdingL: 0 } });
    expect([r.fields.anbPts.value, r.fields.snmpPts.value, r.fields.impaPts.value]).toEqual([5, 6, 3]); // ANB 7: 4+1; SN–MP 40: 2+2·2; IMPA 101: 1+2
    expect(r.fields.anbPts.missing).toBeUndefined();
    expect(r.fields.counted.value).toBe(7);
    // the typed value is only for when the cephalometric analysis has none
    expect(read(own, { ceph: { sna: 86, snb: 80, snmp: 30, impa: 90 } }).fields.snmpPts.value).toBe(0);
    expect(read(own, { ceph: { sna: 86, snb: 80, snmp: 30, impa: 90 } }).fields.anbPts.value).toBe(4);
  });

  it('the count says it is of the parts available, and the missing ones are still named', () => {
    const r = read({}, { orthoAnalysis: { overjet: 6 } });
    expect(r.fields.counted.label.en).toBe('Parts counted, of the parts available (of 7)');
    expect(r.fields.counted.value).toBe(1);
    expect(r.fields.impaPts.missing?.map((m) => m.en)).toEqual(['IMPA (cephalometric analysis, or typed below)']);
  });

  it('with no other record at all there is no total', () => {
    const r = read({}, {});
    expect(r.fields.total.filled).toBe(false);
    expect(r.fields.counted.value).toBe(0);
  });

  it('a typed ANB or a calculated one both work; a typed ANB in the ceph record is used as it is', () => {
    expect(read({}, { ceph: { sna: 86, snb: 80, anb: 1 } }).fields.anbPts.value).toBe(0); // the typed 1°, not 6
    expect(read({}, { ceph: { sna: 86, snb: 80 } }).fields.anbPts.value).toBe(4); // calculated 6°
  });

  it('a total that is only typed points still counts them', () => {
    expect(read({ otherPts: 4 }, {}).fields.total.value).toBe(4);
  });
});

describe('it never claims to be an official ABO score', () => {
  it('says so in the title, the form footnote, the total and the web card', () => {
    expect(DI_DISCLAIMER.en).toBe('Based on the ABO Discrepancy Index (not an official ABO score)');
    expect(COMPLEXITY_SCHEMA.title.en).toContain('based on the ABO Discrepancy Index');
    expect(COMPLEXITY_SCHEMA.standard?.en).toContain('not an official ABO score');
    expect(COMPLEXITY_SCHEMA.standard?.ar).toContain('وليس درجة رسمية');
    const fields = COMPLEXITY_SCHEMA.sections.flatMap((s) => [...s.fields]);
    expect(fields.find((f) => f.key === 'total')?.label.en).toContain('not an official ABO score');
    expect(fields.find((f) => f.key === 'total')?.label.ar).toContain('وليس درجة رسمية');
    const t = toTable(COMPLEXITY_SCHEMA, { otherPts: 4 }, 'en', readContextFor(caseWith({}), NOW));
    expect(JSON.stringify(t.rows)).toContain('not an official ABO score');
    expect(JSON.stringify(toTable(COMPLEXITY_SCHEMA, { otherPts: 4 }, 'ar', readContextFor(caseWith({}), NOW)).rows)).toContain('وليس درجة رسمية');
  });

  it('cites the published sheet on the parts it scores', () => {
    for (const f of COMPLEXITY_SCHEMA.sections.flatMap((s) => [...s.fields]).filter((x) => ['ojPts', 'obPts', 'occPts', 'anbPts', 'snmpPts', 'impaPts', 'total'].includes(x.key))) expect(f.source, f.key).toBe(ABO_2016);
  });
});

describe('quiet prompts', () => {
  it('asks for the crossbite teeth when the overjet is negative and none is recorded', () => {
    const keys = (widgets: Record<string, unknown>) => complexityReview({}, readContextFor(caseWith(widgets), NOW)).map((n) => n.key);
    expect(keys({ orthoAnalysis: { overjet: -2 } })).toEqual(['noCrossbiteTeeth']);
    expect(keys({ orthoAnalysis: { overjet: -2, crossbite: ['11'] } })).toEqual([]);
    expect(keys({ orthoAnalysis: { overjet: 4 } })).toEqual([]);
    expect(keys({})).toEqual([]);
    expect(complexityReview({})).toEqual([]);
  });
});

describe('slides and the web page', () => {
  const ctx = (widgets: Record<string, unknown>, lang: 'en' | 'ar' = 'en'): DeckContext => ({ c: { patient: { name: '', cc: '', fileNo: '', dob: '', gender: '', age: '' }, widgets, output: { lang } }, sp: { widgets: ['caseComplexity'] } }) as unknown as DeckContext;
  const records = { orthoAnalysis: { overjet: 6, overbite: 4, crowdingU: 3, crowdingL: 6, molarR: 'II', molarL: 'II-half' }, ceph: { sna: 86, snb: 78, snmp: 40, impa: 102 } };

  it('is not printed for a case where nobody entered anything here: the other records alone never print an unofficial score', () => {
    expect(widgetPages(ctx(records), 'caseComplexity')).toEqual([]);
    expect(widgetPages(ctx({ ...records, caseComplexity: { formatVersion: 1 } }), 'caseComplexity')).toEqual([]);
    expect(widgetSlides(ctx(records))).toEqual([]);
  });

  it('is printed with every part and the total once the dentist has recorded something', () => {
    const pages = widgetPages(ctx({ ...records, caseComplexity: { formatVersion: 1, impinging: 'no', otherPts: 2 } }), 'caseComplexity');
    expect(pages).toHaveLength(1);
    const rows = pages[0].table.rows.map((r) => [r[0], typeof r[1] === 'string' ? r[1] : r[1].text]);
    expect(rows.find((r) => String(r[0]).startsWith('Overjet points'))![1]).toBe('3');
    expect(rows.find((r) => String(r[0]).startsWith('Total points'))![1]).toBe('33 pts');
    expect(String(rows.find((r) => String(r[0]).startsWith('Total points'))![0])).toContain('not an official ABO score');
    expect(widgetSlides(ctx({ ...records, caseComplexity: { otherPts: 2 } })).map((s) => s.id)).toEqual(['caseComplexity']);
  });

  it('the tool is registered with its own definition', () => {
    expect(WIDGET_DEFS.caseComplexity.isFilled({ otherPts: 3 })).toBe(true);
    expect(WIDGET_DEFS.caseComplexity.isFilled({})).toBe(false);
  });
});

describe('wording that follows the ABO scoring sheet exactly', () => {
  it('a gap between the upper central incisors counts from 2 mm (the sheet reads “≥ 2.0 mm”), a midline difference from 3 mm', () => {
    const text = JSON.stringify(COMPLEXITY_SCHEMA);
    expect(text).toContain('a gap of 2 mm or more between the upper central incisors');
    expect(text).not.toContain('a gap over 2 mm');
    expect(text).toContain('midline difference of 3 mm or more');
  });
});
