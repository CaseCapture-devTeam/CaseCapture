/**
 * The rows of the orthodontic analysis that the cephalometric tracing fills in by itself: the six mappings (below, inside, above the norm), the
 * order of the measurements each one is read from, the dentist's own choice winning, and the specialties without a cephalogram.
 */
import { describe, expect, it } from 'vitest';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { setNorm } from '@/features/templates/clinicalOps';
import { startClinical } from '../clinicalConfig';
import { readContextForSpecialty } from '../effective';
import { readContextFor, toolOf } from '../registry';
import { interpret, isFilled, suggestions, toTable, activeSetIds } from '../schema';
import { CEPH_DERIVED, ORTHO_SCHEMA, ORTHO_SETS } from './orthoAnalysis.tool';

const patient = { name: '', gender: '', age: '', dob: '' } as never;
const rcOf = (ceph?: Record<string, unknown>, who: Record<string, string> = {}) => readContextFor({ patient: { ...(patient as object), ...who } as never, widgets: ceph ? { ceph: { formatVersion: 1, ...ceph } } : {} });
const read = (ceph: Record<string, unknown> | undefined, own: Record<string, unknown> = {}) => interpret(ORTHO_SCHEMA, own, rcOf(ceph)).fields;
const valueOf = (ceph: Record<string, unknown> | undefined, key: string, own: Record<string, unknown> = {}) => read(ceph, own)[key]!.value;

describe('the six rows the cephalogram fills in', () => {
  it('are the first section, in a set that is on by default', () => {
    expect(ORTHO_SCHEMA.sections[0]!.id).toBe('fromCeph');
    expect(ORTHO_SCHEMA.sections[0]!.fields.map((f) => f.key)).toEqual(['skeletalClass', 'verticalPattern', 'upperIncisors', 'lowerIncisors', 'lips', 'profile']);
    const set = ORTHO_SETS.find((s) => s.id === 'fromCeph')!;
    expect(set.fields).toEqual(CEPH_DERIVED.map((f) => f.key));
    expect(activeSetIds(ORTHO_SCHEMA, {})).toContain('fromCeph');
    expect(activeSetIds(ORTHO_SCHEMA, {})).toContain('core');
  });

  it('are plain choices with no chips of their own, reading the ceph tool only as an optional graded number', () => {
    for (const f of CEPH_DERIVED) {
      expect(f.derive!.from.tool).toBe('ceph');
      for (const o of f.options) expect(o.suggest ?? []).toEqual([]);
      for (const ref of Object.values(f.derive!.inputs)) expect(ref).toMatchObject({ tool: 'ceph', optional: true });
    }
  });

  // [key, ceph numbers below / inside / above the norm, values]
  const cases: [string, Record<string, number>[], string[]][] = [
    ['skeletalClass', [{ sna: 78, snb: 82 }, { sna: 82, snb: 80 }, { sna: 86, snb: 78 }], ['III', 'I', 'II']], // ANB -4 / 2 / 8
    ['verticalPattern', [{ fma: 18 }, { fma: 25 }, { fma: 33 }], ['low', 'average', 'high']], // Tweed 25 ± 3
    ['upperIncisors', [{ u1sn: 90 }, { u1sn: 103 }, { u1sn: 116 }], ['retroclined', 'normal', 'proclined']], // 103 ± 6
    ['lowerIncisors', [{ impa: 78 }, { impa: 90 }, { impa: 102 }], ['retroclined', 'normal', 'proclined']], // 90 ± 5
    ['lips', [{ eLower: -6 }, { eLower: -2 }, { eLower: 2 }], ['retrusive', 'normal', 'protrusive']], // -2 ± 2
    ['profile', [{ convexityAngle: -12 }, { convexityAngle: 2 }, { convexityAngle: 14 }], ['concave', 'straight', 'convex']], // -8.5 to 10
  ];
  for (const [key, inputs, values] of cases) {
    it(`${key}: below, inside and above the norm`, () => {
      inputs.forEach((ceph, i) => expect(valueOf(ceph, key), JSON.stringify(ceph)).toBe(values[i]));
    });
  }

  it('give the second measurement when the first is not there, and the first when both are', () => {
    // vertical pattern: FMA first, else SN-MP (32 ± 5)
    expect(valueOf({ snmp: 40 }, 'verticalPattern')).toBe('high');
    expect(valueOf({ snmp: 32 }, 'verticalPattern')).toBe('average');
    expect(valueOf({ snmp: 24 }, 'verticalPattern')).toBe('low');
    expect(valueOf({ fma: 25, snmp: 45 }, 'verticalPattern')).toBe('average');
    // upper incisors: U1-SN first, else U1-NA (22 ± 2)
    expect(valueOf({ u1na: 30 }, 'upperIncisors')).toBe('proclined');
    expect(valueOf({ u1na: 12 }, 'upperIncisors')).toBe('retroclined');
    expect(valueOf({ u1sn: 103, u1na: 30 }, 'upperIncisors')).toBe('normal');
    // lower incisors: IMPA first, else L1-NB (25 ± 2)
    expect(valueOf({ l1nb: 31 }, 'lowerIncisors')).toBe('proclined');
    expect(valueOf({ impa: 90, l1nb: 35 }, 'lowerIncisors')).toBe('normal');
    // lips: the lower lip first, else the upper lip (-4 ± 2)
    expect(valueOf({ eUpper: -1 }, 'lips')).toBe('protrusive');
    expect(valueOf({ eUpper: -8 }, 'lips')).toBe('retrusive');
    expect(valueOf({ eLower: -2, eUpper: 3 }, 'lips')).toBe('normal');
  });

  it('skeletal class: the class the dentist confirmed in the ceph tool comes before the ANB band', () => {
    const ceph = { sna: 86, snb: 78, skeletalClass: { value: 'I', decision: 'overridden', suggested: 'II' } }; // ANB says II; he confirmed I
    expect(valueOf(ceph, 'skeletalClass')).toBe('I');
    expect(read(ceph, {}).skeletalClass!.derivedFrom!.reason!.en).toBe('Class confirmed in the cephalometric analysis');
    expect(valueOf({ sna: 86, snb: 78 }, 'skeletalClass')).toBe('II');
    expect(read({ sna: 86, snb: 78 }, {}).skeletalClass!.derivedFrom!.reason!.en).toBe('ANB 8°: Skeletal Class II');
    // an ANB typed in the ceph tool counts the same
    expect(valueOf({ anb: 6 }, 'skeletalClass')).toBe('II');
  });

  it('say why, with the measurement, its value and the wording of its band', () => {
    expect(read({ fma: 33 }, {}).verticalPattern!.derivedFrom!.reason!.en).toBe('FMA 33°: High angle / vertical grower');
    expect(read({ fma: 25 }, {}).verticalPattern!.derivedFrom!.reason!.en).toBe('FMA 25°: within the norm');
    expect(read({ fma: 25 }, {}).verticalPattern!.derivedFrom!.reason!.ar).toContain('ضمن المعدل');
    expect(read({ impa: 102 }, {}).lowerIncisors!.derivedFrom!.label).toEqual({ en: 'ceph', ar: 'السيفالومتري' });
  });

  it('the dentist’s own choice wins, and says what the cephalogram gives now when it differs', () => {
    const r = read({ fma: 33 }, { verticalPattern: 'average' }).verticalPattern!;
    expect(r.value).toBe('average');
    expect(r.derivedFrom).toBeUndefined();
    expect(r.sourceNow).toMatchObject({ value: 'high' });
    // the numbers change: his choice stays
    expect(valueOf({ fma: 20 }, 'verticalPattern', { verticalPattern: 'average' })).toBe('average');
  });

  it('are empty choices without ceph numbers, without a ceph tool, and for a value that is not graded', () => {
    for (const f of CEPH_DERIVED) {
      expect(read(undefined, {})[f.key]!.filled, f.key).toBe(false);
      expect(read({}, {})[f.key]!.filled, f.key).toBe(false);
    }
    // no context at all (a reading made from this tool alone)
    expect(interpret(ORTHO_SCHEMA, {}).fields.skeletalClass!.filled).toBe(false);
    // a child's McNamara lengths are not graded; unrelated numbers say nothing about these rows
    expect(read({ coA: 80 }, {}).skeletalClass!.filled).toBe(false);
  });

  it('never fill the orthodontic analysis by themselves: no data of its own, no slide, no chips', () => {
    const rc = rcOf({ sna: 86, snb: 78, fma: 33, u1sn: 116, impa: 102, eLower: 2, convexityAngle: 14 });
    expect(isFilled(ORTHO_SCHEMA, {})).toBe(false);
    expect(toolOf('orthoAnalysis')!.def.isFilled({})).toBe(false);
    const reading = interpret(ORTHO_SCHEMA, {}, rc);
    expect(reading.filled).toBe(0);
    expect(reading.derived).toBe(6);
    expect(toolOf('orthoAnalysis')!.def.toTable!({}, { c: { widgets: { ceph: { sna: 86, snb: 78 } } } as never, rc }).rows).toEqual([]);
    expect(toolOf('orthoAnalysis')!.def.pages!({}, { c: { widgets: {} } as never, rc })).toEqual([]);
    expect(suggestions(ORTHO_SCHEMA, {}, 'ortho', rc)).toEqual([]);
    // once the dentist records something of his own, the rows print, without any “from ceph” words
    const table = toTable(ORTHO_SCHEMA, { overjet: 6 }, 'en', rc);
    const text = JSON.stringify(table.rows);
    expect(text).toContain('Skeletal class');
    expect(text).toContain('Proclined');
    expect(text).not.toMatch(/ceph|calculated/i);
  });

  it('print on a slide of their own after the bite and alignment rows, so the first slide is as full as it was', () => {
    const rc = rcOf({ sna: 86, snb: 78, fma: 33, u1sn: 116, impa: 102, eLower: 2, convexityAngle: 14 });
    const data = { overjet: 6, overbite: 5, molarR: 'II', molarL: 'II', crowdingU: 6, crowdingL: 5 };
    const pages = toolOf('orthoAnalysis')!.def.pages!(data, { c: { widgets: { orthoAnalysis: data }, specialty: 'ortho' } as never, rc });
    expect(pages.map((p) => p.suffix)).toEqual([undefined, 'From the cephalogram']);
    const first = JSON.stringify(pages[0]!.table.rows);
    expect(first).not.toContain('Skeletal class');
    expect(pages[0]!.table.rows).toHaveLength(6);
    expect(pages[1]!.table.rows).toHaveLength(6);
    expect(pages[1]!.table.rows.map((r) => (typeof r[1] === 'string' ? r[1] : r[1]!.text))).toEqual(['Class II', 'High angle', 'Proclined', 'Proclined', 'Protrusive', 'Convex']);
  });

  it('read the same on the clear-aligner specialty as plain empty choices (it lists no cephalogram)', () => {
    expect(BUILT_IN_SPECIALTIES.aligner!.widgets).toContain('orthoAnalysis');
    expect(BUILT_IN_SPECIALTIES.aligner!.widgets).not.toContain('ceph');
    const rc = readContextForSpecialty({ patient, widgets: {} }, BUILT_IN_SPECIALTIES.aligner);
    const reading = interpret(ORTHO_SCHEMA, {}, rc);
    for (const f of CEPH_DERIVED) expect(reading.fields[f.key]!.filled).toBe(false);
  });

  it('follow a ceph norm the dentist’s template edited, exactly as the ceph form does', () => {
    const c = { patient, widgets: { ceph: { formatVersion: 1, fma: 33 } } };
    expect(interpret(ORTHO_SCHEMA, {}, readContextForSpecialty(c, undefined)).fields.verticalPattern!.value).toBe('high');
    const mine = { clinical: setNorm(startClinical(['teeth', 'ceph', 'orthoAnalysis']), 'ceph', 'fma', { mean: 32, sd: 3 }) };
    expect(interpret(ORTHO_SCHEMA, {}, readContextForSpecialty(c, mine)).fields.verticalPattern!.value).toBe('average');
    // the plain reading of the same case still uses the standard norm
    expect(interpret(ORTHO_SCHEMA, {}, readContextFor(c)).fields.verticalPattern!.value).toBe('high');
  });
});
