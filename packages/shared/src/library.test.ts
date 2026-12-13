import { describe, expect, it } from 'vitest';
import {
  LIBRARY_MAX_CORRECTIONS,
  LIBRARY_MAX_LEARNED,
  LIBRARY_MAX_PAIRS,
  LIBRARY_MAX_TEMPLATES,
  isLearnedFieldAllowed,
  isPairSideAllowed,
  librarySchema,
} from './library.js';

const template = (over: Record<string, unknown> = {}) => ({
  id: 'ortho',
  name: 'Orthodontics',
  nameAr: 'تقويم الأسنان',
  icon: '🦷',
  desc: 'Braces',
  descAr: 'تقويم',
  titles: { problem: 'Problem list', steps: 'Treatment steps', plan: 'Treatment plan' },
  problem: [{ label: 'Skeletal', presets: ['Class I skeletal'], slot: 0 }],
  steps: [{ label: 'Phase', presets: [] }],
  plan: [{ label: 'Appliance', presets: ['Fixed'], why: ['Crowding'], key: 'Appliance' }],
  findings: ['Crowding'],
  cc: ['Crooked teeth'],
  caseTypes: ['Class II'],
  photoCats: [{ id: 'extraoral', label: 'Extra-oral', kind: 'face' }],
  shots: [{ label: 'Frontal', cat: 'extraoral', icon: 'face-front' }],
  widgets: ['cephalometry'],
  builtIn: false,
  baseId: 'ortho',
  updatedAt: 1_790_000_000_000,
  ...over,
});
const learned = (over: Record<string, unknown> = {}) => ({
  id: 'ortho|plan.appliance::fixed',
  field: 'ortho|plan.appliance',
  value: 'Fixed',
  count: 3,
  lastUsed: 1_790_000_000_000,
  custom: false,
  pinned: false,
  hidden: false,
  ...over,
});
const pair = (over: Record<string, unknown> = {}) => ({ id: 'a||b', a: 'ortho|findings=crowding', b: 'ortho|plan.appliance=fixed', count: 2, ...over });
const correction = (over: Record<string, unknown> = {}) => ({
  id: 7,
  specialty: 'ortho',
  features: [0.1, 0.5, 0.2, 0.3, 0.1, 0.9, 0.4, 0.2],
  nameHint: '',
  from: 'extraoral',
  to: 'intraoral',
  at: 1_790_000_000_000,
  ...over,
});
const file = (over: Record<string, unknown> = {}) => ({ v: 1, templates: [template()], learned: [learned()], pairs: [pair()], corrections: [correction()], ...over });
const ok = (x: unknown) => librarySchema.safeParse(x).success;
const codes = (x: unknown) => {
  const r = librarySchema.safeParse(x);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

describe('the library file', () => {
  it('accepts rows shaped like the ones the web app stores, and an empty library', () => {
    expect(ok(file())).toBe(true);
    expect(ok({ v: 1, templates: [], learned: [], pairs: [], corrections: [] })).toBe(true);
  });

  it('accepts a template with the optional parts (base snapshot, next slot, clinical section)', () => {
    const t = template({
      baseVersion: 3,
      baseSnapshot: { problem: [], steps: [], plan: [], findings: [], cc: [], caseTypes: [], photoCats: [], shots: [] },
      nextSlot: { problem: 4, steps: 2 },
      clinicalAt: 1_790_000_000_000,
      clinical: { v: 1, tools: [{ id: 'perio', on: true, own: [{ id: 'cf_a', label: 'Mobility' }] }], baseTools: ['perio'] },
    });
    expect(ok(file({ templates: [t] }))).toBe(true);
  });

  it("accepts a dentist's own template: a `t_…` id, their own name and icon, no standard behind it, and the hidden / deleted marks", () => {
    const own = template({ id: 't_k3j9x0a1b2c4', baseId: 't_k3j9x0a1b2c4', name: 'Full mouth', nameAr: 'Full mouth', icon: 'crown', desc: '', descAr: '' });
    expect(ok(file({ templates: [own] }))).toBe(true);
    expect(ok(file({ templates: [{ ...own, hidden: true }] }))).toBe(true);
    // the row of a deleted template stays (same id) with the time it was deleted, so every device hears about it
    expect(ok(file({ templates: [{ ...own, deletedAt: 1_790_000_000_500, updatedAt: 1_790_000_000_500 }] }))).toBe(true);
    // the two marks keep their types
    expect(ok(file({ templates: [{ ...own, hidden: 'yes' }] }))).toBe(false);
    expect(ok(file({ templates: [{ ...own, deletedAt: -1 }] }))).toBe(false);
    expect(ok(file({ templates: [{ ...own, deletedAt: 'now' }] }))).toBe(false);
    // the usual caps still hold for a name of its own
    expect(ok(file({ templates: [{ ...own, name: 'x'.repeat(201) }] }))).toBe(false);
  });

  it('refuses a missing or wrong version, an unknown key anywhere, and wrong types', () => {
    expect(ok(file({ v: 2 }))).toBe(false);
    expect(ok({ templates: [], learned: [], pairs: [], corrections: [] })).toBe(false);
    expect(ok({ ...file(), kv: [] })).toBe(false);
    expect(ok(file({ templates: [template({ extra: 1 })] }))).toBe(false);
    expect(ok(file({ templates: [template({ titles: { problem: 'a', steps: 'b', plan: 'c', more: 'd' } })] }))).toBe(false);
    expect(ok(file({ learned: [learned({ note: 'x' })] }))).toBe(false);
    expect(ok(file({ pairs: [pair({ note: 'x' })] }))).toBe(false);
    expect(ok(file({ corrections: [correction({ patient: 'x' })] }))).toBe(false);
    expect(ok(file({ learned: [learned({ count: '3' })] }))).toBe(false);
    expect(ok(file({ templates: [template({ builtIn: 'no' })] }))).toBe(false);
    expect(ok(null)).toBe(false);
  });

  it('keeps every free string at 200 characters or less (a long name or chip is refused with a short code)', () => {
    expect(ok(file({ templates: [template({ name: 'x'.repeat(200) })] }))).toBe(true);
    expect(codes(file({ templates: [template({ name: 'x'.repeat(201) })] }))).toEqual(['library_too_long']);
    expect(ok(file({ templates: [template({ findings: ['y'.repeat(201)] })] }))).toBe(false);
    expect(ok(file({ templates: [template({ plan: [{ label: 'A', presets: ['z'.repeat(201)] }] })] }))).toBe(false);
    expect(ok(file({ learned: [learned({ id: `ortho|plan.appliance::${'v'.repeat(201)}`, value: 'v'.repeat(201) })] }))).toBe(false);
  });

  it('caps the number of rows', () => {
    const many = <T>(n: number, row: (i: number) => T) => Array.from({ length: n }, (_, i) => row(i));
    expect(ok(file({ templates: many(LIBRARY_MAX_TEMPLATES, (i) => template({ id: `t${i}x`, baseId: 'ortho' })) }))).toBe(true);
    expect(codes(file({ templates: many(LIBRARY_MAX_TEMPLATES + 1, (i) => template({ id: `t${i}x` })) }))).toEqual(['library_too_many']);
    const l = (i: number) => learned({ id: `ortho|plan.appliance::v${i}`, value: `v${i}` });
    expect(ok(file({ learned: many(LIBRARY_MAX_LEARNED, l) }))).toBe(true);
    expect(ok(file({ learned: many(LIBRARY_MAX_LEARNED + 1, l) }))).toBe(false);
    const p = (i: number) => pair({ id: `p${i}`, count: 1 });
    expect(ok(file({ pairs: many(LIBRARY_MAX_PAIRS, p) }))).toBe(true);
    expect(ok(file({ pairs: many(LIBRARY_MAX_PAIRS + 1, p) }))).toBe(false);
    expect(ok(file({ corrections: many(LIBRARY_MAX_CORRECTIONS, () => correction()) }))).toBe(true);
    expect(ok(file({ corrections: many(LIBRARY_MAX_CORRECTIONS + 1, () => correction()) }))).toBe(false);
  });

  it('refuses two rows with the same id', () => {
    expect(codes(file({ templates: [template(), template()] }))).toEqual(['library_duplicate']);
    expect(codes(file({ learned: [learned(), learned()] }))).toEqual(['library_duplicate']);
    expect(codes(file({ pairs: [pair(), pair()] }))).toEqual(['library_duplicate']);
  });

  it('bounds the clinical section of a template: an object, at most 8 levels deep, at most 64 KB', () => {
    const nest = (depth: number): unknown => (depth === 0 ? 'leaf' : { n: nest(depth - 1) });
    // the clinical object itself is level 1, so nest(8) is exactly 8 levels
    expect(ok(file({ templates: [template({ clinical: nest(8) })] }))).toBe(true);
    expect(codes(file({ templates: [template({ clinical: nest(9) })] }))).toEqual(['library_json_too_deep_or_large']);
    expect(ok(file({ templates: [template({ clinical: ['not', 'an', 'object'] })] }))).toBe(false);
    expect(ok(file({ templates: [template({ clinical: 'text' })] }))).toBe(false);
    expect(ok(file({ templates: [template({ clinical: { blob: 'x'.repeat(64 * 1024) } })] }))).toBe(false);
    expect(ok(file({ templates: [template({ clinical: { blob: 'x'.repeat(60 * 1024) } })] }))).toBe(true);
  });
});

describe('privacy: what the library refuses', () => {
  it('learns words only for clinical vocabulary fields', () => {
    for (const field of [
      'ortho|findings',
      'ortho|casetype',
      'ortho|problem.0',
      'endo|steps.3',
      'ortho|plan.appliance',
      'ortho|plan.row-2',
      'ortho|why.appliance.fixed braces',
      'my_special-1|findings',
    ]) {
      expect(isLearnedFieldAllowed(field), field).toBe(true);
    }
    for (const field of [
      'ortho|cc', // the chief complaint, in the patient's own words
      'cc',
      'patient',
      'patient.name',
      'ortho|patient',
      'ortho|doctor',
      'ortho|clinic',
      'ortho|notes',
      'ortho|findings.extra|x',
      'ortho|plan.',
      'ortho|problem.a b',
      'Ortho|findings',
      '|findings',
      'ortho|plan.a\nb',
      `ortho|plan.${'x'.repeat(201)}`,
      '',
    ]) {
      expect(isLearnedFieldAllowed(field), field).toBe(false);
    }
  });

  it('refuses a learned row from the chief-complaint field or from any unknown field (the whole file is refused)', () => {
    expect(codes(file({ learned: [learned({ id: 'ortho|cc::pain', field: 'ortho|cc', value: 'Pain' })] }))).toEqual(['library_field_forbidden']);
    expect(ok(file({ learned: [learned({ id: 'ortho|patient::mona', field: 'ortho|patient', value: 'Mona' })] }))).toBe(false);
    expect(ok(file({ learned: [learned({ id: 'ortho|doctor::dr x', field: 'ortho|doctor', value: 'Dr X' })] }))).toBe(false);
  });

  it('requires a learned id to belong to its own field', () => {
    expect(ok(file({ learned: [learned({ id: 'something else' })] }))).toBe(false);
  });

  it('checks both sides of a pair the same way', () => {
    expect(isPairSideAllowed('ortho|findings=crowding')).toBe(true);
    expect(isPairSideAllowed('ortho|plan.appliance=fixed=braces')).toBe(true);
    expect(isPairSideAllowed('ortho|cc=pain')).toBe(false);
    expect(isPairSideAllowed('ortho|findings=')).toBe(false);
    expect(isPairSideAllowed('=crowding')).toBe(false);
    expect(isPairSideAllowed('no equals sign')).toBe(false);
    expect(codes(file({ pairs: [pair({ a: 'ortho|cc=toothache' })] }))).toEqual(['library_field_forbidden']);
    expect(ok(file({ pairs: [pair({ b: 'patient=mona' })] }))).toBe(false);
  });

  it('accepts a photo correction only with an EMPTY file-name hint (a file name can hold a patient\'s name)', () => {
    expect(ok(file({ corrections: [correction({ nameHint: '' })] }))).toBe(true);
    expect(codes(file({ corrections: [correction({ nameHint: 'mona ahmed front smile' })] }))).toEqual(['library_name_hint_forbidden']);
    expect(ok(file({ corrections: [correction({ nameHint: ' ' })] }))).toBe(false);
    expect(ok(file({ corrections: [correction({ nameHint: undefined })] }))).toBe(false);
  });

  it('keeps corrections to numbers and two category ids', () => {
    expect(ok(file({ corrections: [correction({ features: [] })] }))).toBe(true);
    expect(ok(file({ corrections: [correction({ features: Array.from({ length: 17 }, () => 0.5) })] }))).toBe(false);
    expect(ok(file({ corrections: [correction({ features: ['0.5'] })] }))).toBe(false);
    expect(ok(file({ corrections: [correction({ from: 'Mona Ahmed' })] }))).toBe(false);
    expect(ok(file({ corrections: [correction({ to: '' })] }))).toBe(false);
    expect(ok(file({ corrections: [correction({ specialty: 'Ortho!' })] }))).toBe(false);
  });

  it('never echoes a value in an error code', () => {
    const r = librarySchema.safeParse(file({ corrections: [correction({ nameHint: 'secret-patient-name' })], learned: [learned({ id: 'x|cc::secret-word', field: 'x|cc', value: 'secret-word' })] }));
    expect(r.success).toBe(false);
    expect(JSON.stringify(!r.success && r.error.issues.map((i) => i.message))).not.toMatch(/secret/);
  });
});

describe('the habits section (privacy: only ids, fixed words, counts and dates can ride in it)', () => {
  const habits = (over: Record<string, unknown> = {}) => ({
    keyTaught: { 'findings:caries.deep': { v: 'on', at: 1_790_000_000_000 }, 'perio:calculus': { v: 'off', at: 0 } },
    wayTaught: { crown: { v: 'each', at: 1_790_000_000_000 } },
    toothUsage: { findings: { caries: 4, 'caries.deep': 2 }, plan: { crown: 9 } },
    weeks: ['2026-10-03', '2026-10-10'],
    ...over,
  });
  const withHabits = (h: unknown) => file({ habits: h });

  it('accepts a normal section, an empty one, and a file without it (an old file stays valid)', () => {
    expect(ok(withHabits(habits()))).toBe(true);
    expect(ok(withHabits({}))).toBe(true);
    expect(ok(file())).toBe(true);
  });

  it('refuses a field that is not part of the section', () => {
    expect(ok(withHabits(habits({ notes: 'patient said hello' })))).toBe(false);
    expect(ok(withHabits(habits({ toothUsage: { findings: {}, plan: {}, names: {} } })))).toBe(false);
    expect(ok(withHabits(habits({ keyTaught: { 'findings:caries.deep': { v: 'on', at: 1, note: 'Ahmed' } } })))).toBe(false);
  });

  it('refuses free text as a key: spaces, names, sentences, other scripts, long ids', () => {
    for (const bad of ['findings:Ahmed Ali', 'Ahmed Ali has pain', 'findings:ألم', 'findings:' + 'x'.repeat(121), 'nocolon', ':x', 'a b:c', 'findings:caries deep']) {
      expect(ok(withHabits(habits({ keyTaught: { [bad]: { v: 'on', at: 1 } } }))), bad).toBe(false);
    }
    for (const bad of ['two words', 'ألم', '1crown', 'x'.repeat(33), '']) {
      expect(ok(withHabits(habits({ wayTaught: { [bad]: { v: 'all', at: 1 } } }))), bad).toBe(false);
    }
    // a `__proto__` key is dropped by the parser itself, never kept
    const parsed = librarySchema.parse(withHabits(habits({ wayTaught: JSON.parse('{"__proto__":{"v":"all","at":1},"crown":{"v":"all","at":1}}') })));
    expect(Object.keys(parsed.habits?.wayTaught ?? {})).toEqual(['crown']);
    for (const bad of ['Ahmed Ali', 'caries deep', 'caries.deep.x.y', 'ألم', '1caries', '']) {
      expect(ok(withHabits(habits({ toothUsage: { findings: { [bad]: 3 } } }))), bad).toBe(false);
    }
  });

  it('refuses free text as a value: only the fixed words, whole counts, and dates', () => {
    expect(ok(withHabits(habits({ keyTaught: { 'findings:caries': { v: 'Ahmed', at: 1 } } })))).toBe(false);
    expect(ok(withHabits(habits({ keyTaught: { 'findings:caries': { v: 'on', at: '2026' } } })))).toBe(false);
    expect(ok(withHabits(habits({ wayTaught: { crown: { v: 'maybe', at: 1 } } })))).toBe(false);
    expect(ok(withHabits(habits({ toothUsage: { findings: { caries: 'many' } } })))).toBe(false);
    expect(ok(withHabits(habits({ toothUsage: { findings: { caries: 1.5 } } })))).toBe(false);
    expect(ok(withHabits(habits({ toothUsage: { findings: { caries: 0 } } })))).toBe(false);
    expect(ok(withHabits(habits({ weeks: ['last week'] })))).toBe(false);
    expect(ok(withHabits(habits({ weeks: ['2026-10-03T10:00:00'] })))).toBe(false);
    expect(ok(withHabits(habits({ weeks: [5] })))).toBe(false);
  });

  it('caps every map and the weeks', () => {
    const many = (n: number, f: (i: number) => [string, unknown]) => Object.fromEntries(Array.from({ length: n }, (_, i) => f(i)));
    expect(ok(withHabits(habits({ keyTaught: many(400, (i) => [`findings:o${i}`, { v: 'on', at: 1 }]) })))).toBe(true);
    expect(ok(withHabits(habits({ keyTaught: many(401, (i) => [`findings:o${i}`, { v: 'on', at: 1 }]) })))).toBe(false);
    expect(ok(withHabits(habits({ wayTaught: many(81, (i) => [`w${i}`, { v: 'all', at: 1 }]) })))).toBe(false);
    expect(ok(withHabits(habits({ toothUsage: { findings: many(401, (i) => [`o${i}`, 1]) } })))).toBe(false);
    expect(ok(withHabits(habits({ weeks: Array.from({ length: 120 }, () => '2026-10-03') })))).toBe(true);
    expect(ok(withHabits(habits({ weeks: Array.from({ length: 121 }, () => '2026-10-03') })))).toBe(false);
  });

  it('never echoes a value in an error code', () => {
    const r = librarySchema.safeParse(withHabits(habits({ keyTaught: { 'secret patient name': { v: 'on', at: 1 } } })));
    expect(r.success).toBe(false);
    expect(JSON.stringify(!r.success && r.error.issues.map((i) => i.message))).not.toMatch(/secret/);
  });
});
