import { describe, expect, it } from 'vitest';
import { setBandLimits, setNorm } from '@/features/templates/clinicalOps';
import { startClinical } from '../clinicalConfig';
import { readContextFor } from '../registry';
import { perioReadContext } from './readContext';
import { proposeGrade } from './grade';
import { parsePerioChart } from './model';

const patient = { name: '', age: '55', dob: '', gender: 'male', cc: '', fileNo: '' } as never;
// A diabetic patient with HbA1c 7.5.
const widgets = { medicalRisk: { formatVersion: 1, conditions: ['diabetes'], hba1c: 7.5 } };
// A template that moved the HbA1c bands of the Medical risk form (the 7% target to 8%).
const mine = { clinical: setBandLimits(setBandLimits(startClinical(['perio', 'medicalRisk']), 'medicalRisk', 'hba1c', 'lt:7', { lt: 8 }), 'medicalRisk', 'hba1c', 'gte:7|lt:9', { gte: 8, lt: 9 }) };
const data = parsePerioChart({ formatVersion: 1, teeth: {}, boneLossPct: 10 });
const modifiers = (rc: ReturnType<typeof perioReadContext>) => proposeGrade(data, rc).modifiers.map((m) => [m.grade, m.reason.en]);

describe('the periodontal chart reads the Medical risk record through the specialty’s template', () => {
  it('a norm the template edited on the Medical risk form does not change what the grade proposal takes from the record (the typed values), and it is read without a failure', () => {
    // the proposal uses the record's own values and the periodontal limits (HbA1c 7 for Grade C), not the form's display bands
    const plain = modifiers(readContextFor({ patient, widgets }));
    expect(plain).toEqual([['C', 'diabetes, HbA1c 7.5% in the Medical risk record']]);
    expect(modifiers(perioReadContext(patient, widgets, mine))).toEqual(plain);
    expect(perioReadContext(patient, widgets, mine)!.external!('medicalRisk', 'hba1c')).toBe(7.5);
  });

  it('the context really goes through the specialty: the same context the Medical risk form itself reads, so a value one tool takes from another follows that tool’s schema', () => {
    // (the ceph norm the template edited decides the ortho value in the SAME way for this context as for the ortho form)
    const ortho = { clinical: setNorm(startClinical(['teeth', 'ceph', 'orthoAnalysis']), 'ceph', 'fma', { mean: 32, sd: 3 }) };
    const c = { patient, widgets: { ceph: { formatVersion: 1, fma: 33 } } };
    expect(perioReadContext(c.patient, c.widgets, ortho)!.external!('orthoAnalysis', 'verticalPattern')).toBe('average');
    expect(perioReadContext(c.patient, c.widgets, undefined)!.external!('orthoAnalysis', 'verticalPattern')).toBe('high');
  });

  it('without a template section it is exactly the plain reading, and without a patient there is no context', () => {
    expect(modifiers(perioReadContext(patient, widgets, undefined))).toEqual(modifiers(readContextFor({ patient, widgets })));
    expect(perioReadContext(undefined, widgets, mine)).toBeUndefined();
  });
});
