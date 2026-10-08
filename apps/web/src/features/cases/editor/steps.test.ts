import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { BUILT_IN_ORDER, type Specialty } from '@/features/specialties/catalog';
import { stepFor, stepsFor } from './steps';

const ids = (sp: Specialty) => stepsFor(sp).map((s) => s.id);
const cycleIds = (sp: Specialty, widgets?: Record<string, unknown>) => stepsFor(sp, widgets, false, { cycle: true }).map((s) => s.id);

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

describe('the connected flow (the owner\'s switch on): seven steps with three chapters', () => {
  const cycleSteps = (sp = getSpecialty('ortho')) => stepsFor(sp, undefined, false, { cycle: true });

  it('is photos, patient, Diagnose, Plan, Track, notes, export for every built-in specialty (with or without clinical tools)', () => {
    const want = ['photos', 'patient', 'diagnose', 'plan', 'track', 'notes', 'export'];
    for (const id of BUILT_IN_ORDER) expect(cycleIds(getSpecialty(id)), id).toEqual(want);
    expect(cycleIds(withoutClinical())).toEqual(want);
  });

  it('counts photos, patient, Diagnose, Plan, Track and export (six); the notes page stays optional', () => {
    const steps = cycleSteps();
    expect(steps.filter((s) => !s.optional).map((s) => s.id)).toEqual(['photos', 'patient', 'diagnose', 'plan', 'track', 'export']);
    expect(steps.filter((s) => s.optional).map((s) => s.id)).toEqual(['notes']);
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
  });

  it('with the switch off (or no flags at all) it is the earlier ten steps, unchanged', () => {
    const ten = ['photos', 'patient', 'clinical', 'findings', 'problem', 'plan', 'justify', 'steps', 'notes', 'export'];
    expect(ids(getSpecialty('ortho'))).toEqual(ten);
    expect(stepsFor(getSpecialty('ortho'), undefined, false, { cycle: false }).map((s) => s.id)).toEqual(ten);
  });

  it('Diagnose is done when there is a key finding, or a problem chip, or a clinical record', () => {
    const PLAN = { formatVersion: 1, teeth: { '18': { plan: ['extraction'] } } };
    const sp = getSpecialty('ortho');
    const diagnose = cycleSteps(sp).find((s) => s.id === 'diagnose')!;
    const c = blankCase(sp);
    expect(diagnose.done(c, [])).toBe(false);
    c.findings = [{ text: '  ', flag: false }];
    expect(diagnose.done(c, [])).toBe(false);
    c.findings = [{ text: 'Crowding', flag: false }];
    expect(diagnose.done(c, [])).toBe(true);
    c.findings = [];
    c.problem = { '2': [{ text: 'Upper crowding', hl: false }] };
    expect(diagnose.done(c, [])).toBe(true);
    c.problem = {};
    c.widgets = { ceph: { formatVersion: 1, sna: 82 } };
    expect(diagnose.done(c, [])).toBe(true);
    // the planning chart is not a clinical record
    c.widgets = { teethPlan: PLAN };
    expect(diagnose.done(c, [])).toBe(false);
  });

  it('Plan and Track keep today\'s rules', () => {
    const sp = getSpecialty('ortho');
    const [plan, track] = ['plan', 'track'].map((id) => cycleSteps(sp).find((s) => s.id === id)!);
    const c = blankCase(sp);
    expect([plan.done(c, []), track.done(c, [])]).toEqual([false, false]);
    c.plan[0].values = ['Fixed appliance'];
    expect(plan.done(c, [])).toBe(true);
    c.steps = { '0': [{ text: 'Debond', hl: false }] };
    expect(track.done(c, [])).toBe(true);
    c.steps = {};
    c.journey = { v: 1, added: [{ id: 'x:a', specialty: 'implant', title: 'Implant', steps: [{ text: 'Place implant', hl: false }] }] };
    expect(track.done(c, [])).toBe(true);
  });

  it('the justification no longer is a step of its own', () => {
    expect(cycleIds(getSpecialty('ortho'))).not.toContain('justify');
  });
});

describe('stepFor: the one place that knows which step holds which work', () => {
  const on = { cycle: true };
  const off = { cycle: false };

  it('switch on: clinical records, key findings and problem list are Diagnose; justification is Plan; the steps are Track', () => {
    for (const k of ['clinical', 'findings', 'problem', 'diagnose'] as const) expect(stepFor(k, on), k).toBe('diagnose');
    expect(stepFor('justify', on)).toBe('plan');
    expect(stepFor('plan', on)).toBe('plan');
    for (const k of ['steps', 'track'] as const) expect(stepFor(k, on), k).toBe('track');
    for (const k of ['photos', 'patient', 'notes', 'export'] as const) expect(stepFor(k, on), k).toBe(k);
  });

  it('switch off: Diagnose is the clinical records (or the key findings without clinical tools); Track is the treatment steps; the rest is itself', () => {
    expect(stepFor('diagnose', off)).toBe('clinical');
    expect(stepFor('diagnose', off, { hasClinical: true })).toBe('clinical');
    expect(stepFor('diagnose', off, { hasClinical: false })).toBe('findings');
    expect(stepFor('track', off)).toBe('steps');
    for (const k of ['photos', 'patient', 'clinical', 'findings', 'problem', 'plan', 'justify', 'steps', 'notes', 'export'] as const) expect(stepFor(k, off), k).toBe(k);
  });

  it('always answers with a step of the flow in use', () => {
    const all = ['photos', 'patient', 'diagnose', 'clinical', 'findings', 'problem', 'plan', 'justify', 'steps', 'track', 'notes', 'export'] as const;
    for (const k of all) {
      expect(cycleIds(getSpecialty('ortho')), `on:${k}`).toContain(stepFor(k, on));
      expect(ids(getSpecialty('ortho')), `off:${k}`).toContain(stepFor(k, off));
      // (a link to the clinical records of a specialty that has none was never a step: it opens the first one)
      if (k !== 'clinical') expect(ids(withoutClinical()), `off, no clinical:${k}`).toContain(stepFor(k, off, { hasClinical: false }));
    }
  });
});
