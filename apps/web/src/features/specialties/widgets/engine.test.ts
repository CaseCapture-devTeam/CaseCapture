import { afterEach, describe, expect, it } from 'vitest';
import { ageFromDob, ageFromText, patientInfoOf, resolveNorm, ruleLabel, sexOf } from './context';
import { TOOL_BY_ID, readContextFor } from './registry';
import { activeKeys, activeSetIds, fieldNorm, interpret, isFilled, normSetOf, parseWidgetData, suggestions, toTable, type ReadContext, type WidgetData } from './schema';
import { additiveViolations, schemaShape } from './schemaKeys';
import { TOY, TOY_ENGINE, TOY_REPEAT } from './testSchema';
import type { ClinicalTool } from './tool';

const NOW = new Date('2026-10-03T12:00:00Z');

/* ---------------------------------------------------------------- patient facts */

describe('patient sex and age from the case details', () => {
  it('reads the sex in English and Arabic and leaves anything else unknown', () => {
    expect(sexOf('Male')).toBe('male');
    expect(sexOf(' female ')).toBe('female');
    expect(sexOf('ذكر')).toBe('male');
    expect(sexOf('أنثى')).toBe('female');
    expect(sexOf('')).toBeUndefined();
    expect(sexOf('other')).toBeUndefined();
    expect(sexOf(undefined)).toBeUndefined();
  });

  it('reads the typed age (years, months, Arabic digits) and refuses nonsense', () => {
    expect(ageFromText('27')).toBe(27);
    expect(ageFromText('27 years')).toBe(27);
    expect(ageFromText('٢٧')).toBe(27);
    expect(ageFromText('6 months')).toBeCloseTo(0.5);
    expect(ageFromText('about 30')).toBeUndefined();
    expect(ageFromText('')).toBeUndefined();
    expect(ageFromText('250')).toBeUndefined();
  });

  it('reads a date of birth only when it cannot be read two ways', () => {
    expect(ageFromDob('1998-04-02', NOW)).toBeCloseTo(28.5, 0);
    expect(ageFromDob('13/04/2000', NOW)).toBeCloseTo(26.5, 0); // day 13 cannot be a month
    expect(ageFromDob('04/02/2000', NOW)).toBeUndefined(); // 4 Feb or 2 Apr: not guessed
    expect(ageFromDob('2999-01-01', NOW)).toBeUndefined();
    expect(ageFromDob('2001-02-31', NOW)).toBeUndefined();
  });

  it('puts them together: the typed age wins over the date of birth, a missing detail stays missing', () => {
    expect(patientInfoOf({ gender: 'Male', age: '30', dob: '1990-01-01' }, NOW)).toEqual({ sex: 'male', ageYears: 30 });
    expect(patientInfoOf({ gender: '', age: '', dob: '2000-06-15' }, NOW)?.sex).toBeUndefined();
    expect(patientInfoOf({ gender: 'Female', age: '', dob: '' }, NOW)).toEqual({ sex: 'female' });
    expect(patientInfoOf(undefined)).toEqual({});
  });
});

/* ---------------------------------------------------------------- norms by sex and age */

describe('norms that depend on sex and age', () => {
  const impa = TOY_ENGINE.sections[0].fields.find((f) => f.key === 'impa')!;
  const norm = impa.kind === 'number' ? impa.norm : undefined;

  it('picks the first rule that fits, else the general norm and says so', () => {
    expect(resolveNorm(norm, { sex: 'male', ageYears: 30 })).toMatchObject({ basis: 'matched', norm: { mean: 92, sd: 5 } });
    expect(resolveNorm(norm, { sex: 'female', ageYears: 30 })).toMatchObject({ basis: 'matched', norm: { mean: 88, sd: 5 } });
    expect(resolveNorm(norm, { ageYears: 10 })).toMatchObject({ basis: 'matched', norm: { mean: 95, sd: 6 } }); // an age rule needs no sex
    expect(resolveNorm(norm, { sex: 'male' })).toMatchObject({ basis: 'general', norm: { mean: 90, sd: 5 } }); // age unknown: not guessed
    expect(resolveNorm(norm, { sex: 'male', ageYears: 15 })).toMatchObject({ basis: 'general' }); // between the bands
    expect(resolveNorm(norm, undefined)).toMatchObject({ basis: 'general' });
    expect(resolveNorm({ mean: 1, sd: 1 }, undefined)).toEqual({ norm: { mean: 1, sd: 1 }, basis: 'fixed' });
    expect(resolveNorm(undefined, undefined)).toEqual({ basis: 'fixed' });
  });

  it('age bands are from-inclusive and to-exclusive', () => {
    expect(resolveNorm(norm, { ageYears: 11.99 }).basis).toBe('matched');
    expect(resolveNorm(norm, { ageYears: 12 }).basis).toBe('general');
    expect(resolveNorm(norm, { sex: 'male', ageYears: 18 }).basis).toBe('matched');
    expect(resolveNorm(norm, { sex: 'male', ageYears: 17.99 }).basis).toBe('general');
  });

  it('names who a rule is for in both languages', () => {
    expect(ruleLabel({ sex: 'male', ageFrom: 18, norm: { mean: 1, sd: 1 } })).toEqual({ en: 'male, 18+ years', ar: 'ذكور، 18 سنة فما فوق' });
    expect(ruleLabel({ ageTo: 12, norm: { mean: 1, sd: 1 } }).en).toBe('under 12 years');
    expect(ruleLabel({ sex: 'female', norm: { mean: 1, sd: 1 }, label: { en: 'Own', ar: 'خاص' } })).toEqual({ en: 'Own', ar: 'خاص' });
  });

  it('the reading, the status and the norm text follow the patient', () => {
    const male: ReadContext = { patient: { sex: 'male', ageYears: 30 } };
    const female: ReadContext = { patient: { sex: 'female', ageYears: 30 } };
    const none: ReadContext = {};
    const at = (ctx: ReadContext | undefined) => interpret(TOY_ENGINE, { impa: 97 }, ctx).fields.impa;
    expect(at(male)).toMatchObject({ normText: '92 ± 5°', normBasis: 'matched', status: 'normal' });
    expect(at(female)).toMatchObject({ normText: '88 ± 5°', normBasis: 'matched', status: 'high', interpretation: { en: 'Proclined lower incisors' } });
    expect(at(none)).toMatchObject({ normText: '90 ± 5°', normBasis: 'general', status: 'high' });
    expect(at(undefined).normBasis).toBe('general');
    expect(at(male).normLabel?.en).toBe('male, 18+ years');
    // a plain norm is not touched by any of this
    expect(interpret(TOY_ENGINE, { sna: 85 }, male).fields.sna.normBasis).toBeUndefined();
  });

  it('describes a norm without a value (for the form) and lists it for the review document', () => {
    expect(fieldNorm(impa as never, { sex: 'female', ageYears: 40 })).toMatchObject({ text: '88 ± 5°', basis: 'matched' });
    expect(fieldNorm(impa as never, undefined)).toMatchObject({ text: '90 ± 5°', basis: 'general' });
  });

  it('the exported table says which norm it used', () => {
    const t = (ctx: ReadContext | undefined, lang: 'en' | 'ar' = 'en') => toTable(TOY_ENGINE, { impa: 97 }, lang, ctx).rows[0];
    expect(t({ patient: { sex: 'male', ageYears: 30 } })[2]).toBe('92 ± 5° (male, 18+ years)');
    expect(t(undefined)[2]).toBe('90 ± 5° (general norm)');
    expect(t(undefined, 'ar')[2]).toBe('90 ± 5° (معدل عام)');
  });
});

/* ---------------------------------------------------------------- analysis sets */

describe('analysis sets', () => {
  it('uses the default set until the dentist chooses; unknown ids are ignored; none is allowed', () => {
    expect(activeSetIds(TOY_ENGINE, {})).toEqual(['steiner']);
    expect(activeSetIds(TOY_ENGINE, { _sets: ['tweed', 'steiner'] })).toEqual(['tweed', 'steiner']);
    expect(activeSetIds(TOY_ENGINE, { _sets: ['tweed', 'nope'] })).toEqual(['tweed']);
    expect(activeSetIds(TOY_ENGINE, { _sets: [] })).toEqual([]);
    expect(activeSetIds(TOY, {})).toEqual([]); // a tool without sets
    expect(activeKeys(TOY, {})).toBeUndefined();
  });

  it('shows the fields of the chosen sets plus the fields that are in no set', () => {
    const keys = (sets?: string[]) => [...activeKeys(TOY_ENGINE, sets ? { _sets: sets } : {})!].sort();
    expect(keys()).toEqual(['age', 'boneLoss', 'complexity', 'dmft', 'free', 'grade', 'impa', 'molar', 'sna', 'snb']);
    expect(keys(['tweed'])).toEqual(['age', 'boneLoss', 'complexity', 'dmft', 'fma', 'free', 'grade', 'impa', 'molar']);
    expect(keys([])).toEqual(['age', 'boneLoss', 'complexity', 'dmft', 'free', 'grade', 'molar']);
  });

  it('a measurement in two sets keeps ONE key and ONE value, shown when either set is on', () => {
    const data = { sna: 85, impa: 97, fma: 30, _sets: ['tweed'] };
    const r = interpret(TOY_ENGINE, data);
    expect(r.fields.impa).toMatchObject({ filled: true, value: 97 });
    expect(r.fields.impa.hidden).toBeUndefined();
    expect(r.fields.sna.hidden).toBe(true);
    expect(r.fields.fma.hidden).toBeUndefined();
    expect(parseWidgetData(TOY_ENGINE, data).impa).toBe(97);
    expect(Object.keys(parseWidgetData(TOY_ENGINE, { impa: 97, _sets: ['steiner', 'tweed'] })).filter((k) => k === 'impa')).toHaveLength(1);
  });

  it('values of a set that is off are kept in the data, never deleted', () => {
    const stored = { sna: 85, snb: 80, _sets: ['tweed'] };
    const data = parseWidgetData(TOY_ENGINE, stored);
    expect(data.sna).toBe(85);
    expect(data.snb).toBe(80);
    expect(data._sets).toEqual(['tweed']);
    // and they come back when the set is switched on again
    expect(interpret(TOY_ENGINE, { ...data, _sets: ['steiner', 'tweed'] }).fields.sna).toMatchObject({ filled: true, value: 85 });
    expect(isFilled(TOY_ENGINE, { sna: 85, _sets: ['tweed'] })).toBe(true);
  });

  it('a set that is off stays out of the readings, the findings, the chips and the export', () => {
    const data = { sna: 85, impa: 97, _sets: ['tweed'] };
    const r = interpret(TOY_ENGINE, data, { patient: { sex: 'female', ageYears: 30 } });
    expect(r.findings.map((f) => f.key)).toEqual(['impa']); // SNA is high but its set is off
    expect(suggestions(TOY_ENGINE, data, undefined, { patient: { sex: 'female', ageYears: 30 } }).map((s) => s.text)).toEqual(['Proclined lower incisors']);
    const table = toTable(TOY_ENGINE, data, 'en');
    expect(table.rows.map((row) => row[0])).toEqual(['IMPA']);
    const both = toTable(TOY_ENGINE, { ...data, _sets: ['steiner', 'tweed'] }, 'en');
    expect(both.rows.map((row) => row[0])).toEqual(['SNA', 'IMPA']);
    expect(r.sets).toMatchObject({ selected: ['tweed'], isDefault: false });
    expect(interpret(TOY_ENGINE, {}).sets).toMatchObject({ selected: ['steiner'], isDefault: true });
  });

  it('the counts of a section only count the fields in use', () => {
    const sec = (sets: string[]) => interpret(TOY_ENGINE, { _sets: sets }).sections[0];
    expect(sec(['steiner']).total).toBe(4); // sna, snb, impa, free
    expect(sec(['steiner', 'tweed']).total).toBe(5);
    expect(sec([]).total).toBe(1);
  });

  it('a calculation still reads values of a set that is off (the value is real)', () => {
    const t = { id: 't', version: 1, title: { en: 't', ar: 't' }, slideTitle: { en: 't', ar: 't' }, sets: [{ id: 'a', label: { en: 'a', ar: 'a' }, fields: ['p', 'q'] }, { id: 'b', label: { en: 'b', ar: 'b' }, fields: ['r'] }], defaultSets: ['b'], sections: [{ id: 's', title: { en: 's', ar: 's' }, fields: [{ kind: 'number', key: 'p', label: { en: 'p', ar: 'p' }, min: 0, max: 9 }, { kind: 'number', key: 'q', label: { en: 'q', ar: 'q' }, min: 0, max: 9 }, { kind: 'computed', key: 'r', label: { en: 'r', ar: 'r' }, min: 0, max: 99, from: ['p', 'q'], compute: (v: Record<string, number | undefined>) => (v.p ?? 0) + (v.q ?? 0) }] }] } as const;
    const r = interpret(t as never, { p: 2, q: 3 });
    expect(r.fields.p.hidden).toBe(true);
    expect(r.fields.r).toMatchObject({ filled: true, value: 5, derived: true });
  });
});

/* ---------------------------------------------------------------- typed inputs: other tools, choices, missing */

const caseWith = (widgets: Record<string, unknown>, patient = { gender: '', age: '', dob: '' }) => ({ patient: { name: '', cc: '', fileNo: '', ...patient }, widgets });

describe('calculations that read another tool or a choice', () => {
  const cephHigh = { sna: 86, snb: 79, snmp: 40, impa: 95 }; // ANB is worked out by ceph itself (86 − 79 = 7)
  const ortho = { overjet: 5 };

  it('reads values of other tools of the same case, even a value the other tool calculated', () => {
    const rc = readContextFor(caseWith({ ceph: cephHigh, orthoAnalysis: ortho }), NOW);
    expect(rc.external?.('ceph', 'anb')).toBe(7);
    expect(rc.external?.('ceph', 'snmp')).toBe(40);
    expect(rc.external?.('orthoAnalysis', 'overjet')).toBe(5);
    const r = interpret(TOY_ENGINE, { molar: 'II' }, rc).fields.complexity;
    expect(r).toMatchObject({ filled: true, value: 4 + 2 + 2 + 1, derived: true, interpretation: { en: 'Complex' }, status: 'flag' });
    expect(r.missing).toBeUndefined();
  });

  it('a missing input is named, nothing is guessed and the calculation does not run', () => {
    const noOrtho = readContextFor(caseWith({ ceph: cephHigh }), NOW);
    const r = interpret(TOY_ENGINE, {}, noOrtho).fields.complexity;
    expect(r.filled).toBe(false);
    expect(r.value).toBeUndefined();
    expect(r.missing?.map((m) => m.en)).toEqual(['Overjet (orthodontic analysis)']);
    const nothing = interpret(TOY_ENGINE, {}, readContextFor(caseWith({}), NOW)).fields.complexity;
    expect(nothing.missing?.map((m) => m.en)).toEqual(['ANB (cephalometric analysis)', 'SN–MP (cephalometric analysis)', 'Overjet (orthodontic analysis)']);
    expect(nothing.missing?.map((m) => m.ar)[0]).toBe('ANB (التحليل السيفالومتري)');
    // no context at all: the other tools are simply not there
    expect(interpret(TOY_ENGINE, {}).fields.complexity.missing).toHaveLength(3);
  });

  it('an optional input does not stop the calculation (it gets undefined)', () => {
    const rc = readContextFor(caseWith({ ceph: cephHigh, orthoAnalysis: ortho }), NOW);
    expect(interpret(TOY_ENGINE, {}, rc).fields.complexity.value).toBe(8); // no molar chosen: 4 + 2 + 2
  });

  it('a band can depend on a choice of this tool; with a required input missing it is skipped and the result says so', () => {
    const rc = readContextFor(caseWith({ ceph: { sna: 80, snb: 80, snmp: 30 }, orthoAnalysis: { overjet: 2 } }), NOW);
    expect(interpret(TOY_ENGINE, { molar: 'I' }, rc).fields.complexity).toMatchObject({ value: 0, interpretation: { en: 'Simple' } });
    expect(interpret(TOY_ENGINE, { molar: 'II' }, rc).fields.complexity).toMatchObject({ value: 1, interpretation: undefined }); // the "Simple" band is for molar ≠ II
  });

  it('ignores a value of the wrong type as missing', () => {
    const rc = readContextFor(caseWith({ ceph: { sna: 86, snb: 79 } }), NOW);
    expect(rc.external?.('ceph', 'sna')).toBe(86);
    expect(rc.external?.('orthoAnalysis', 'molarR')).toBeUndefined();
    expect(rc.external?.('nonsense', 'x')).toBeUndefined();
    expect(rc.external?.('ceph', 'nonsense')).toBeUndefined();
  });

  it('counts DMFT from the tooth chart of the case', () => {
    const chart = { teeth: { '16': { status: ['caries'] }, '26': { status: ['missing'] }, '36': { status: ['restoration', 'crown'] }, '46': { status: ['crown'] } } };
    const rc = readContextFor(caseWith({ teeth: chart }), NOW);
    const r = interpret(TOY_ENGINE, {}, rc).fields.dmft;
    expect(r).toMatchObject({ filled: true, value: 3 });
    expect(r.derived).toBeUndefined(); // read-only: it is never "typed", so it is not shown as a stand-in
    const none = interpret(TOY_ENGINE, {}, readContextFor(caseWith({}), NOW)).fields.dmft;
    expect(none.filled).toBe(false);
    expect(none.missing?.map((m) => m.en)).toEqual(['Tooth chart']);
  });

  it('the patient of the case reaches the norms through the same context', () => {
    const rc = readContextFor(caseWith({}, { gender: 'Female', age: '30', dob: '' }), NOW);
    expect(rc.patient).toEqual({ sex: 'female', ageYears: 30 });
    expect(interpret(TOY_ENGINE, { impa: 97 }, rc).fields.impa.normText).toBe('88 ± 5°');
  });

  describe('a tool that reads itself through another one gets "missing", not a loop', () => {
    const loop = (id: string, other: string): ClinicalTool => ({
      id,
      def: { id, name: { en: id, ar: id }, slideTitle: { en: id, ar: id }, isFilled: () => false },
      editor: () => Promise.reject(new Error('not used')),
      schema: {
        id, version: 1, title: { en: id, ar: id }, slideTitle: { en: id, ar: id },
        sections: [{ id: 's', title: { en: 's', ar: 's' }, fields: [{ kind: 'computed', key: 'v', label: { en: 'v', ar: 'v' }, min: 0, max: 9, from: [], inputs: { o: { tool: other, key: 'v', type: 'number' } }, compute: (_v, x) => (x.o as number) + 1 }] }],
      },
    });
    const table = TOOL_BY_ID as Record<string, ClinicalTool>;
    afterEach(() => {
      delete table.loopA;
      delete table.loopB;
    });

    it('terminates', () => {
      table.loopA = loop('loopA', 'loopB');
      table.loopB = loop('loopB', 'loopA');
      const rc = readContextFor(caseWith({}), NOW);
      expect(rc.external?.('loopA', 'v')).toBeUndefined();
      expect(interpret(table.loopA.schema!, {}, rc).fields.v.missing).toHaveLength(1);
    });
  });
});

/* ---------------------------------------------------------------- proposals */

describe('proposals: the app suggests, the dentist confirms', () => {
  const grade = (data: unknown, ctx?: ReadContext) => interpret(TOY_ENGINE, data, ctx).fields.grade;

  it('computes a suggestion with a one-line reason, and never stores it', () => {
    const r = grade({ boneLoss: 3, age: 5 });
    expect(r.proposal?.suggested).toMatchObject({ value: 'B', reason: { en: 'bone loss / age = 0.6' } });
    expect(r.proposal?.suggested?.label.en).toBe('Grade B');
    expect(r.filled).toBe(false); // nothing is chosen until the dentist chooses
    expect(r.value).toBeUndefined();
    expect(parseWidgetData(TOY_ENGINE, { boneLoss: 3, age: 5 }).grade).toBeUndefined(); // reading never writes
    expect(isFilled(TOY_ENGINE, { boneLoss: 3, age: 5 })).toBe(true); // (the typed numbers are data, the grade is not)
    expect(isFilled(TOY_ENGINE, {})).toBe(false);
    expect(grade({ boneLoss: 12, age: 10 }).proposal?.suggested?.value).toBe('C');
    expect(grade({ boneLoss: 1, age: 10 }).proposal?.suggested?.value).toBe('A');
  });

  it('says which inputs are missing instead of guessing', () => {
    const r = grade({ boneLoss: 3 });
    expect(r.proposal?.suggested).toBeUndefined();
    expect(r.missing?.map((m) => m.en)).toEqual(['Age at diagnosis']);
    expect(grade({}).missing?.map((m) => m.en)).toEqual(['Bone loss', 'Age at diagnosis']);
  });

  it('keeps the dentist’s choice and how it came about; only that choice is read', () => {
    const accepted = grade({ boneLoss: 3, age: 5, grade: { value: 'B', decision: 'accepted', suggested: 'B' } });
    expect(accepted).toMatchObject({ filled: true, value: 'B', status: 'none', proposal: { decision: 'accepted', differs: false } });
    const overridden = grade({ boneLoss: 3, age: 5, grade: { value: 'C', decision: 'overridden', suggested: 'B' } });
    expect(overridden).toMatchObject({ filled: true, value: 'C', status: 'flag', proposal: { decision: 'overridden', differs: true } });
    expect(overridden.proposal?.suggested?.value).toBe('B');
    // chips and tones come from the dentist's value only
    expect(grade({ grade: { value: 'A' } })).toMatchObject({ value: 'A', status: 'normal', proposal: { decision: 'chosen' } });
  });

  it('notices that the suggestion moved after the dentist accepted (the dentist’s value stays)', () => {
    const r = grade({ boneLoss: 12, age: 10, grade: { value: 'B', decision: 'accepted', suggested: 'B' } });
    expect(r.value).toBe('B');
    expect(r.proposal).toMatchObject({ differs: true, decision: 'accepted' });
    expect(r.proposal?.suggested?.value).toBe('C');
  });

  it('stores nothing but a valid option, and an old plain string reads as "chosen"', () => {
    expect(parseWidgetData(TOY_ENGINE, { grade: 'B' }).grade).toEqual({ value: 'B', decision: 'chosen' });
    expect(parseWidgetData(TOY_ENGINE, { grade: { value: 'B', decision: 'accepted', suggested: 'B' } }).grade).toEqual({ value: 'B', decision: 'accepted', suggested: 'B' });
    const bad = parseWidgetData(TOY_ENGINE, { grade: { value: 'Z', decision: 'accepted' } });
    expect(bad.grade).toBeUndefined();
    expect(bad._flagged).toEqual({ grade: { value: 'Z', decision: 'accepted' } });
    expect(parseWidgetData(TOY_ENGINE, { grade: { value: 'B', decision: 'who-knows', suggested: 'Q' } }).grade).toEqual({ value: 'B', decision: 'chosen' });
  });

  it('exports print the dentist’s value only, never the suggestion', () => {
    const table = toTable(TOY_ENGINE, { boneLoss: 3, age: 5, grade: { value: 'C', decision: 'overridden', suggested: 'B' } }, 'en');
    const row = table.rows.find((r) => r[0] === 'Grade')!;
    expect(row[1]).toMatchObject({ text: 'Grade C', flag: true });
    expect(JSON.stringify(table)).not.toContain('bone loss / age');
    // a suggestion that was never accepted is not printed at all
    expect(toTable(TOY_ENGINE, { boneLoss: 3, age: 5 }, 'en').rows.some((r) => r[0] === 'Grade')).toBe(false);
  });
});

/* ---------------------------------------------------------------- nothing is lost: round trip, kept but flagged */

describe('what is stored survives a load and save', () => {
  const twice = (def: Parameters<typeof parseWidgetData>[0], raw: unknown) => parseWidgetData(def, parseWidgetData(def, raw));

  it('keeps unknown keys of any shape at the top level', () => {
    const raw = { sna: 83, future: { a: [1, { b: 2 }], c: null }, list: [1, 'x'], flag: true };
    const d = parseWidgetData(TOY_ENGINE, raw);
    expect(d.future).toEqual({ a: [1, { b: 2 }], c: null });
    expect(d.list).toEqual([1, 'x']);
    expect(d.flag).toBe(true);
    expect(twice(TOY_ENGINE, raw)).toEqual(d);
  });

  it('keeps unknown keys inside repeat groups, and inside a repeat in a repeat', () => {
    const raw = {
      sites: [
        { id: 'a', width: 5, tooth: ['36'], keep: { deep: [1, 2, 3] }, tags: ['x', 'y'], canals: [{ id: 'c1', name: 'MB1', wl: 20, extra: { n: [1] }, mine: 'yes' }] },
      ],
    };
    const d = parseWidgetData(TOY_REPEAT, raw);
    const site = (d.sites as Record<string, unknown>[])[0];
    expect(site.keep).toEqual({ deep: [1, 2, 3] });
    expect(site.tags).toEqual(['x', 'y']);
    const canal = (site.canals as Record<string, unknown>[])[0];
    expect(canal.extra).toEqual({ n: [1] });
    expect(canal.mine).toBe('yes');
    expect(twice(TOY_REPEAT, raw)).toEqual(d);
  });

  it('keeps an impossible number, an unknown choice and bad tooth numbers as "kept but flagged" instead of dropping them', () => {
    const raw = { sna: 400, snb: 'abc', molar: 'IV', xb: undefined, note: 'x' };
    const d = parseWidgetData(TOY_ENGINE, { ...raw, impa: 5, grade: 'Z' });
    expect(d.sna).toBeUndefined();
    expect(d._flagged).toEqual({ sna: 400, snb: 'abc', molar: 'IV', impa: 5, grade: 'Z' });
    // …and the reading names them, without using them
    const r = interpret(TOY_ENGINE, d);
    expect(r.flagged.map((f) => [f.key, f.reason])).toEqual(expect.arrayContaining([['sna', 'range'], ['snb', 'format'], ['molar', 'choice'], ['impa', 'range']]));
    expect(r.flagged.find((f) => f.key === 'sna')).toMatchObject({ min: 50, max: 110, text: '400' });
    expect(r.fields.sna.filled).toBe(false);
    expect(toTable(TOY_ENGINE, d, 'en').rows).toEqual([]);
    // saving and loading again changes nothing
    expect(twice(TOY_ENGINE, d)).toEqual(d);
  });

  it('keeps the values of a list that are not accepted, next to the ones that are', () => {
    const d = parseWidgetData(TOY, { habits: ['digit', 'nail'], xb: '16, 99, 11', risk: { snore: true, ghost: true }, note: 'abcdefghijklmnop' });
    expect(d.habits).toEqual(['digit']);
    expect(d.xb).toEqual(['16', '11']);
    expect(d.risk).toEqual({ snore: true });
    expect(d.note).toBe('abcdefghij');
    expect(d._flagged).toEqual({ habits: ['nail'], xb: ['99'], risk: { ghost: true }, note: 'abcdefghijklmnop' });
    expect(twice(TOY, d)).toEqual(d);
  });

  it('keeps groups beyond the maximum and entries that are not groups, aside', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, width: 7 }));
    const d = parseWidgetData(TOY_REPEAT, { sites: [...many, 'junk'] });
    expect((d.sites as unknown[]).length).toBe(4);
    expect((d._flagged as { sites: unknown[] }).sites).toEqual([{ id: 's4', width: 7 }, { id: 's5', width: 7 }, 'junk']);
    expect(twice(TOY_REPEAT, { sites: [...many, 'junk'] })).toEqual(d);
  });

  it('inside a group an out-of-range value is kept on the group', () => {
    const d = parseWidgetData(TOY_REPEAT, { sites: [{ id: 'a', width: 99, diameter: 4 }] });
    expect(d.sites).toEqual([{ id: 'a', diameter: 4, _flagged: { width: 99 } }]);
    const read = interpret(TOY_REPEAT, d).groups.sites[0];
    expect(read.flagged).toHaveLength(1);
    expect(read.flagged[0]).toMatchObject({ key: 'width', reason: 'range', min: 1, max: 20 });
  });

  it('takes a kept value back when the field accepts it later (a widened range or a new option)', () => {
    const narrow = parseWidgetData(TOY_ENGINE, { sna: 112 });
    expect(narrow._flagged).toEqual({ sna: 112 });
    const widened = { ...TOY_ENGINE, sections: TOY_ENGINE.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f.key === 'sna' && f.kind === 'number' ? { ...f, max: 120 } : f)) })) };
    const later = parseWidgetData(widened, narrow);
    expect(later.sna).toBe(112);
    expect(later._flagged).toBeUndefined();
    // a new option does the same for a choice
    const old = parseWidgetData(TOY_ENGINE, { molar: 'III' });
    const grown = { ...TOY_ENGINE, sections: TOY_ENGINE.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f.key === 'molar' && f.kind === 'select' ? { ...f, options: [...f.options, { value: 'III', label: { en: 'Class III', ar: 'Class III' } }] } : f)) })) };
    expect(parseWidgetData(grown, old).molar).toBe('III');
  });

  it('a stored prototype key does nothing', () => {
    const d = parseWidgetData(TOY_ENGINE, JSON.parse('{"__proto__":{"polluted":1},"sna":83,"sites":[{"__proto__":{"x":1}}]}'));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(d, 'polluted')).toBe(false);
  });

  it('remembers the sets and the norm set it was read with (the norm set is "standard" until a dentist has own norms)', () => {
    const d: WidgetData = parseWidgetData(TOY_ENGINE, { _sets: ['tweed', 3, 'tweed', 'steiner'], _normSet: ' custom ' });
    expect(d._sets).toEqual(['tweed', 'steiner']);
    expect(d._normSet).toBe('custom');
    expect(normSetOf(d)).toBe('custom');
    expect(normSetOf(parseWidgetData(TOY_ENGINE, {}))).toBe('standard');
    expect(interpret(TOY_ENGINE, {}).normSet).toBe('standard');
    expect(interpret(TOY_ENGINE, { _normSet: 'egypt-2026' }).normSet).toBe('egypt-2026');
    expect(parseWidgetData(TOY_ENGINE, { _normSet: 5 })._normSet).toBeUndefined();
  });

  it('data with nothing usable is still not "filled"', () => {
    expect(isFilled(TOY_ENGINE, { sna: 999 })).toBe(false);
  });
});

/* ---------------------------------------------------------------- additive schemas */

describe('a schema may only add keys and options', () => {
  const base = schemaShape(TOY);

  it('describes every key, kind, option and score item', () => {
    expect(base.fields.sna).toMatchObject({ kind: 'number', min: 50, max: 110 });
    expect(base.fields.molar).toEqual({ kind: 'select', options: ['I', 'II'] });
    expect(base.fields.risk).toEqual({ kind: 'score', items: ['bp', 'snore', 'tired'] });
    expect(schemaShape(TOY_REPEAT).fields.sites.children?.canals.children?.wl).toMatchObject({ kind: 'number' });
    expect(schemaShape(TOY_ENGINE).fields.grade).toEqual({ kind: 'proposal', options: ['A', 'B', 'C'] });
  });

  it('accepts additions, a moved section and changed numbers', () => {
    const grown = {
      ...TOY,
      sections: [
        { id: 'new', title: { en: 'n', ar: 'n' }, fields: [{ kind: 'number', key: 'extra', label: { en: 'e', ar: 'e' }, min: 0, max: 1 } as const] },
        ...TOY.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f.key === 'molar' && f.kind === 'select' ? { ...f, options: [...f.options, { value: 'III', label: { en: 'III', ar: 'III' } }] } : f)) })),
      ],
    };
    expect(additiveViolations(base, schemaShape(grown))).toEqual([]);
  });

  it('flags a deleted or renamed key, a removed option, a changed kind and a lower version', () => {
    const without = (key: string) => ({ ...TOY, sections: TOY.sections.map((s) => ({ ...s, fields: s.fields.filter((f) => f.key !== key) })) });
    expect(additiveViolations(base, schemaShape(without('sna')))).toEqual(['sna: removed or renamed']);
    const renamed = { ...TOY, sections: TOY.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f.key === 'snb' ? { ...f, key: 'snB' } : f)) })) };
    expect(additiveViolations(base, schemaShape(renamed))).toEqual(['snb: removed or renamed']);
    const fewer = { ...TOY, sections: TOY.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f.key === 'molar' && f.kind === 'select' ? { ...f, options: f.options.slice(0, 1) } : f)) })) };
    expect(additiveViolations(base, schemaShape(fewer))).toEqual(['molar: option "II" removed or renamed']);
    const kind = { ...TOY, sections: TOY.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f.key === 'note' ? { kind: 'number', key: 'note', label: f.label, min: 0, max: 1 } as const : f)) })) };
    expect(additiveViolations(base, schemaShape(kind))).toEqual(['note: kind changed from text to number']);
    expect(additiveViolations(base, schemaShape({ ...TOY, version: 0 }))).toEqual(['version went down from 1 to 0']);
    // inside a repeat group
    const rep = schemaShape(TOY_REPEAT);
    const noWl = { ...TOY_REPEAT, sections: [{ ...TOY_REPEAT.sections[0], fields: TOY_REPEAT.sections[0].fields.map((f) => (f.kind === 'repeat' ? { ...f, fields: f.fields.filter((x) => x.key !== 'width') } : f)) }] };
    expect(additiveViolations(rep, schemaShape(noWl))).toEqual(['sites.width: removed or renamed']);
  });

  const tweak = (key: string, change: Record<string, unknown>) => ({ ...TOY, sections: TOY.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f.key === key ? ({ ...f, ...change } as typeof f) : f)) })) });

  it('flags a narrowed entry range, accepts a widened one', () => {
    expect(additiveViolations(base, schemaShape(tweak('sna', { min: 60 })))).toEqual(['sna: minimum raised from 50 to 60 (saved values could stop fitting)']);
    expect(additiveViolations(base, schemaShape(tweak('sna', { max: 100 })))).toEqual(['sna: maximum lowered from 110 to 100 (saved values could stop fitting)']);
    expect(additiveViolations(base, schemaShape(tweak('sna', { min: 40, max: 130 })))).toEqual([]);
  });

  it('flags a field hidden with no proposal that took its place, and a dropped legacyKey', () => {
    expect(additiveViolations(base, schemaShape(tweak('sna', { hidden: true })))).toEqual(['sna: hidden with no proposal that reads it (legacyKey)']);
    const proposal = { kind: 'proposal', key: 'grade2', label: { en: 'g', ar: 'g' }, options: [{ value: 'A', label: { en: 'A', ar: 'A' } }], inputs: {}, propose: () => undefined, legacyKey: 'molar' } as const;
    const old = { ...TOY, sections: [...TOY.sections, { id: 'p', title: { en: 'p', ar: 'p' }, fields: [proposal] }] };
    const shipped = schemaShape(old);
    expect(shipped.fields.grade2.legacyKey).toBe('molar');
    // replacing molar's control by the proposal (molar hidden, the proposal reads it) is the allowed way
    const replaced = { ...old, sections: old.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f.key === 'molar' ? ({ ...f, hidden: true } as typeof f) : f)) })) };
    expect(additiveViolations(schemaShape(old), schemaShape(replaced))).toEqual([]);
    expect(additiveViolations(base, schemaShape(replaced))).toEqual([]);
    const dropped = { ...old, sections: old.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f.key === 'grade2' ? ({ ...f, legacyKey: undefined } as typeof f) : f)) })) };
    expect(additiveViolations(shipped, schemaShape(dropped))).toEqual(['grade2: legacyKey "molar" dropped or changed (old values would stop reading)']);
  });

  it('flags a removed analysis set, a measurement dropped from a set and a changed default set', () => {
    const sets = [{ id: 'one', label: { en: '1', ar: '1' }, fields: ['sna', 'snb'] }, { id: 'two', label: { en: '2', ar: '2' }, fields: ['snb'] }];
    const shipped = schemaShape({ ...TOY, sets, defaultSets: ['one'] });
    expect(shipped.sets).toEqual({ one: ['sna', 'snb'], two: ['snb'] });
    expect(shipped.defaultSets).toEqual(['one']);
    expect(additiveViolations(shipped, schemaShape({ ...TOY, sets: [...sets, { id: 'three', label: { en: '3', ar: '3' }, fields: ['sna'] }], defaultSets: ['one'] }))).toEqual([]);
    expect(additiveViolations(shipped, schemaShape({ ...TOY, sets: [sets[0]], defaultSets: ['one'] }))).toEqual(['set "two": removed or renamed']);
    expect(additiveViolations(shipped, schemaShape({ ...TOY, sets: [{ ...sets[0], fields: ['sna'] }, sets[1]], defaultSets: ['one'] }))).toEqual(['set "one": measurement "snb" removed from the set']);
    expect(additiveViolations(shipped, schemaShape({ ...TOY, sets, defaultSets: ['one', 'two'] }))).toEqual(['default sets changed from [one] to [one, two] (old cases would show other analyses)']);
    // a brand-new set may be on by default (it has no history in saved cases); a default set may not go off
    const withNew = [...sets, { id: 'three', label: { en: '3', ar: '3' }, fields: ['sna'] }];
    expect(additiveViolations(shipped, schemaShape({ ...TOY, sets: withNew, defaultSets: ['one', 'three'] }))).toEqual([]);
    expect(additiveViolations(shipped, schemaShape({ ...TOY, sets: withNew, defaultSets: ['three'] }))).toEqual(['default sets changed from [one] to [three] (old cases would show other analyses)']);
  });
});
