import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { BUILT_IN_ORDER, type Specialty } from '@/features/specialties/catalog';
import { stepsFor } from './steps';

const ids = (sp: Specialty) => stepsFor(sp).map((s) => s.id);

/** A specialty the owner published without any clinical tool (or with one the app has no editor for). */
const withoutClinical = (widgets: string[] = []): Specialty => ({ ...getSpecialty('ortho'), widgets });

describe('editor step order', () => {
  it('puts the clinical records after the patient and before the key findings', () => {
    expect(ids(getSpecialty('ortho'))).toEqual(['photos', 'patient', 'clinical', 'findings', 'problem', 'plan', 'justify', 'steps', 'notes', 'export']);
  });

  it('is the same order for every built-in specialty (they all have clinical tools)', () => {
    for (const id of BUILT_IN_ORDER) {
      expect(ids(getSpecialty(id)), id).toEqual(['photos', 'patient', 'clinical', 'findings', 'problem', 'plan', 'justify', 'steps', 'notes', 'export']);
    }
  });

  it('has no clinical step for a specialty without clinical tools, and keeps the rest in the same order', () => {
    expect(ids(withoutClinical())).toEqual(['photos', 'patient', 'findings', 'problem', 'plan', 'justify', 'steps', 'notes', 'export']);
  });

  it('hides the clinical step when the specialty only names tools the app has no editor for', () => {
    expect(ids(withoutClinical(['notAToolYet']))).not.toContain('clinical');
    // one tool with an editor is enough to show it
    expect(ids(withoutClinical(['notAToolYet', 'ceph']))).toContain('clinical');
  });

  it('keeps the clinical step optional, so it never counts in the progress ring', () => {
    const steps = stepsFor(getSpecialty('ortho'));
    expect(steps.find((s) => s.id === 'clinical')!.optional).toBe(true);
    expect(steps.filter((s) => !s.optional).map((s) => s.id)).toEqual(['photos', 'patient', 'findings', 'problem', 'plan', 'steps', 'export']);
    // the other optional steps are unchanged
    expect(steps.filter((s) => s.optional).map((s) => s.id)).toEqual(['clinical', 'justify', 'notes']);
    // with or without clinical tools, the same seven steps are counted
    expect(stepsFor(withoutClinical()).filter((s) => !s.optional)).toHaveLength(7);
  });

  it('gives every step its own id, so a link to /cases/<id>/<step> always lands on the right one', () => {
    const list = ids(getSpecialty('endo'));
    expect(new Set(list).size).toBe(list.length);
  });

  it('still counts the clinical step as done only once a tool has data', () => {
    const sp = getSpecialty('ortho');
    const clinical = stepsFor(sp).find((s) => s.id === 'clinical')!;
    const c = blankCase(sp);
    expect(clinical.done(c, [])).toBe(false);
    c.widgets = { ceph: { formatVersion: 1, sna: 82 } };
    expect(clinical.done(c, [])).toBe(true);
  });
});

describe('the planning tooth chart does not belong to the clinical step', () => {
  const PLAN = { formatVersion: 1, teeth: { '18': { plan: ['extraction'] } } };

  it('a specialty whose only tool is the planning chart gets no empty Clinical step', () => {
    expect(ids(withoutClinical(['teethPlan']))).toEqual(['photos', 'patient', 'findings', 'problem', 'plan', 'justify', 'steps', 'notes', 'export']);
    // any other tool with a form brings the step back
    expect(ids(withoutClinical(['teethPlan', 'ceph']))).toContain('clinical');
    // every built-in specialty that lists the chart still has its clinical step (it lists other tools too)
    for (const id of BUILT_IN_ORDER) if (getSpecialty(id).widgets.includes('teethPlan')) expect(ids(getSpecialty(id)), id).toContain('clinical');
  });

  it('data in the planning chart never makes the Clinical step exist or count as done', () => {
    const only = withoutClinical(['teethPlan']);
    expect(stepsFor(only, { teethPlan: PLAN }).map((s) => s.id)).not.toContain('clinical');
    expect(stepsFor(only, { teethPlan: PLAN }, false).some((s) => s.id === 'clinical')).toBe(false);
    const sp = getSpecialty('ortho');
    const clinical = stepsFor(sp).find((s) => s.id === 'clinical')!;
    const c = blankCase(sp);
    c.widgets = { teethPlan: PLAN };
    expect(clinical.done(c, [])).toBe(false);
    c.widgets = { teethPlan: PLAN, ceph: { formatVersion: 1, sna: 82 } };
    expect(clinical.done(c, [])).toBe(true);
  });

  it('a template that dropped the chart does not turn it into a Clinical step for a case that holds its data', () => {
    const dropped: Specialty = { ...getSpecialty('ortho'), widgets: [], clinical: { v: 1, tools: [{ id: 'teethPlan', on: false }], baseTools: [] } };
    expect(ids(dropped)).not.toContain('clinical');
    expect(stepsFor(dropped, { teethPlan: PLAN }).map((s) => s.id)).not.toContain('clinical');
  });

  it('leaves the Treatment plan step done rule alone: plan rows only', () => {
    const sp = getSpecialty('ortho');
    const plan = stepsFor(sp).find((s) => s.id === 'plan')!;
    const c = blankCase(sp);
    c.widgets = { teethPlan: PLAN };
    expect(plan.done(c, [])).toBe(false);
    c.plan[0].values = ['Fixed appliance'];
    expect(plan.done(c, [])).toBe(true);
  });
});

describe('the treatment steps step counts as filled in', () => {
  const stepsStep = () => stepsFor(getSpecialty('ortho')).find((s) => s.id === 'steps')!;
  it('with chips in a phase, or with steps only in a stage the dentist added', () => {
    const c = blankCase(getSpecialty('ortho'));
    expect(stepsStep().done(c, [])).toBe(false);
    c.journey = { v: 1, added: [{ id: 'x:a', specialty: 'implant', title: 'Implant', steps: [] }] };
    expect(stepsStep().done(c, [])).toBe(false);
    c.journey = { v: 1, added: [{ id: 'x:a', specialty: 'implant', title: 'Implant', steps: [{ text: 'Place implant', hl: false }] }] };
    expect(stepsStep().done(c, [])).toBe(true);
    c.journey = undefined;
    c.steps = { '0': [{ text: 'Debond', hl: false }] };
    expect(stepsStep().done(c, [])).toBe(true);
  });
});
