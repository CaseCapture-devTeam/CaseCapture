import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { BUILT_IN_ORDER, type Specialty } from '@/features/specialties/catalog';
import { stepsFor } from './steps';

const ids = (sp: Specialty) => stepsFor(sp).map((s) => s.id);

/** A specialty the owner published without any clinical tool (or with one the app has no editor for). */
const withoutClinical = (widgets: string[] = []): Specialty => ({ ...getSpecialty('ortho'), widgets });

describe('editor step order', () => {
  it('puts the clinical records after the findings and before the problem list', () => {
    expect(ids(getSpecialty('ortho'))).toEqual(['photos', 'patient', 'findings', 'clinical', 'problem', 'plan', 'justify', 'steps', 'notes', 'export']);
  });

  it('is the same order for every built-in specialty (they all have clinical tools)', () => {
    for (const id of BUILT_IN_ORDER) {
      expect(ids(getSpecialty(id)), id).toEqual(['photos', 'patient', 'findings', 'clinical', 'problem', 'plan', 'justify', 'steps', 'notes', 'export']);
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
