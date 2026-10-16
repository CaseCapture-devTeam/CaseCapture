/**
 * Numbers of the cephalometric report that other tools of the case read: the link table, the two incisor fields of the ceph tool, and a number
 * that is copied (softly, marked "From ceph") until the dentist types his own.
 */
import { describe, expect, it } from 'vitest';
import { CEPH_KEYS } from '@/features/photos/ceph/model';
import { CEPH_NUMBER_LINKS } from './cephLinks';
import { readContextFor, toolOf } from './registry';
import { interpret } from './schema';
import { CEPH_SCHEMA } from './tools/ceph.tool';
import { ORTHO_SCHEMA } from './tools/orthoAnalysis.tool';
import { COMPLEXITY_SCHEMA } from './tools/caseComplexity.tool';

const patient = { name: '', gender: '', age: '', dob: '' } as never;
const rcOf = (ceph?: Record<string, unknown>) => readContextFor({ patient, widgets: ceph ? { ceph: { formatVersion: 1, ...ceph } } : {} });
const ortho = (ceph: Record<string, unknown> | undefined, own: Record<string, unknown> = {}) => interpret(ORTHO_SCHEMA, own, rcOf(ceph)).fields;
const cephFields = new Set(CEPH_SCHEMA.sections.flatMap((s) => s.fields.map((f) => f.key as string)));

describe('the link table', () => {
  it('every key the report reader keeps is a field of the ceph tool or has a line in the table (nothing is dropped silently)', () => {
    const linked = new Set(CEPH_NUMBER_LINKS.map((l) => l.ceph));
    for (const k of CEPH_KEYS) expect(cephFields.has(k) || linked.has(k), k).toBe(true);
  });
  it('each line names a ceph field and a number field that copies exactly that one', () => {
    const schemas: Record<string, typeof ORTHO_SCHEMA> = { orthoAnalysis: ORTHO_SCHEMA };
    for (const l of CEPH_NUMBER_LINKS) {
      expect(cephFields.has(l.ceph), l.ceph).toBe(true);
      const f = schemas[l.tool]!.sections.flatMap((s) => [...s.fields]).find((x) => x.key === l.field);
      expect(f?.kind).toBe('number');
      expect(f && f.kind === 'number' ? f.derive?.input : undefined).toMatchObject({ tool: 'ceph', key: l.ceph, type: 'number', optional: true });
    }
  });
  it('every number field that copies from another tool is in the table', () => {
    const copying = ORTHO_SCHEMA.sections.flatMap((s) => [...s.fields]).filter((f) => f.kind === 'number' && f.derive);
    expect(copying.map((f) => f.key).sort()).toEqual(CEPH_NUMBER_LINKS.filter((l) => l.tool === 'orthoAnalysis').map((l) => l.field).sort());
  });
});

describe('the ceph tool holds overjet and overbite', () => {
  it('in an "Incisor relationship" group, in the default "other measurements" set, with the bands of the orthodontic analysis and no chips', () => {
    const sec = CEPH_SCHEMA.sections.find((s) => s.id === 'incisorRel')!;
    expect(sec.title).toEqual({ en: 'Incisor relationship', ar: 'علاقة القواطع' });
    expect(sec.fields.map((f) => f.key)).toEqual(['overjet', 'overbite']);
    expect(CEPH_SCHEMA.sets!.find((s) => s.id === 'extras')!.fields).toEqual(expect.arrayContaining(['overjet', 'overbite']));
    const r = interpret(CEPH_SCHEMA, { overjet: 7, overbite: -1 }, rcOf()).fields;
    expect(r.overjet).toMatchObject({ filled: true, status: 'flag', interpretation: { en: 'Markedly increased overjet (more than 6 mm)' } });
    expect(r.overbite).toMatchObject({ status: 'flag', interpretation: { en: 'Anterior open bite' } });
    expect(r.overjet!.suggest).toEqual([]);
    expect(sec.fields[0]!.label).toEqual({ en: 'Overjet (mm)', ar: 'البروز الأفقي (Overjet) — مم' });
  });
  it('the orthodontic analysis uses the very same limits', () => {
    const o = ORTHO_SCHEMA.sections.flatMap((s) => [...s.fields]).find((f) => f.key === 'overjet')!;
    const c = CEPH_SCHEMA.sections.flatMap((s) => [...s.fields]).find((f) => f.key === 'overjet')!;
    expect(o.kind === 'number' && c.kind === 'number' && o.norm).toEqual(c.kind === 'number' ? c.norm : 0);
  });
});

describe('a number copied from the ceph tool', () => {
  it('empty here: the ceph number is read, marked as from ceph, graded on its own value, and nothing is stored', () => {
    const f = ortho({ overjet: 7.5, overbite: 2 });
    expect(f.overjet).toMatchObject({ filled: true, value: 7.5, derivedFrom: { tool: 'ceph' }, status: 'flag' });
    expect(f.overjet!.interpretation!.en).toContain('Markedly increased');
    expect(f.overjet!.suggest.length).toBeGreaterThan(0);
    expect(f.overbite).toMatchObject({ value: 2, derivedFrom: { tool: 'ceph' }, status: 'normal' });
    expect(f.overbite!.sourceNow).toBeUndefined();
  });
  it('without a ceph tool, or without the number, it is an ordinary empty number', () => {
    expect(ortho(undefined).overjet).toMatchObject({ filled: false });
    expect(ortho({ sna: 80 }).overjet).toMatchObject({ filled: false });
    expect(ortho({ sna: 80 }).overjet!.derivedFrom).toBeUndefined();
  });
  it('a typed value always wins, is graded on itself, and says what the ceph tool gives when it differs', () => {
    const f = ortho({ overjet: 7.5 }, { overjet: 2 });
    expect(f.overjet).toMatchObject({ value: 2, status: 'normal', sourceNow: { value: '7.5' } });
    expect(f.overjet!.derivedFrom).toBeUndefined();
    expect(f.overjet!.sourceNow!.label.en).toBe('7.5 mm');
    expect(ortho({ overjet: 2 }, { overjet: 2 }).overjet!.sourceNow).toBeUndefined(); // the same number: nothing to say
  });
  it('a typed zero is his own value, not "empty"', () => {
    expect(ortho({ overjet: 5 }, { overjet: 0 }).overjet).toMatchObject({ value: 0, sourceNow: { value: '5' } });
  });
  it('a ceph number out of the field’s range is not copied', () => {
    expect(ortho({ overjet: 99 }).overjet!.filled).toBe(false);
  });
  it('counts as filled-by-itself in the section, never as data of the tool', () => {
    const r = interpret(ORTHO_SCHEMA, {}, rcOf({ overjet: 4 }));
    expect(r.sections.find((s) => s.id === 'incisors')!.derived).toBe(1);
    expect(r.sections.find((s) => s.id === 'incisors')!.filled).toBe(0);
  });
  it('Case complexity picks the copied overjet and overbite up through the orthodontic analysis', () => {
    const c = interpret(COMPLEXITY_SCHEMA, {}, readContextFor({ patient, widgets: { ceph: { formatVersion: 1, overjet: 6, overbite: 4 } } }, new Date('2026-10-03T12:00:00Z'))).fields;
    expect(c.ojPts!.value).toBe(3); // 6 mm, never typed in the orthodontic analysis
    expect(c.obPts!.value).toBe(2); // 4 mm
    // and his own number in the orthodontic analysis wins there too
    const own = interpret(COMPLEXITY_SCHEMA, {}, readContextFor({ patient, widgets: { ceph: { formatVersion: 1, overjet: 6 }, orthoAnalysis: { overjet: 2 } } }, new Date('2026-10-03T12:00:00Z'))).fields;
    expect(own.ojPts!.value).toBe(0);
  });
  it('the ceph tool is registered', () => {
    expect(toolOf('ceph')).toBeTruthy();
  });
});
