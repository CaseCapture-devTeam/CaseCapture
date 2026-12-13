/**
 * What one tool reads from another as a graded number (an input of type `band`): the value, the side of its norm and the wording of its band,
 * from the source tool's own norms - the dentist's, when the specialty's template edited them.
 */
import { describe, expect, it } from 'vitest';
import { setNorm } from '@/features/templates/clinicalOps';
import { startClinical } from './clinicalConfig';
import { readContextForSpecialty } from './effective';
import { readContextFor } from './registry';

const patient = { name: '', gender: '', age: '', dob: '' } as never;
const caseOf = (ceph: Record<string, unknown>, who: Record<string, string> = {}) => ({ patient: { ...(patient as object), ...who } as never, widgets: { ceph: { formatVersion: 1, ...ceph } } });

describe('reading a graded number of another tool', () => {
  it('gives the value, the side of its norm and its band wording (also for a worked-out value)', () => {
    const rc = readContextFor(caseOf({ sna: 86, snb: 78 }));
    const anb = rc.externalBand!('ceph', 'anb')!;
    expect(anb.value).toBe(8);
    expect(anb.at).toBe('high');
    expect(anb.label?.en).toBe('Skeletal Class II');
    expect(anb.abbr).toBe('ANB');
    expect(anb.display.en).toBe('8°');
    expect(rc.externalBand!('ceph', 'fma')).toBeUndefined(); // nothing typed
    expect(readContextFor(caseOf({ fma: 25 })).externalBand!('ceph', 'fma')).toMatchObject({ at: 'normal', value: 25 });
    expect(readContextFor(caseOf({ fma: 33 })).externalBand!('ceph', 'fma')).toMatchObject({ at: 'high' });
    expect(readContextFor(caseOf({ fma: 18 })).externalBand!('ceph', 'fma')).toMatchObject({ at: 'low' });
  });

  it('says nothing for a value that is not graded: not a number, no norm, or an adult value of a child', () => {
    expect(readContextFor(caseOf({ cvm: 'CS3' })).externalBand!('ceph', 'cvm')).toBeUndefined(); // a choice
    expect(readContextFor(caseOf({ occSn: 14 })).externalBand!('ceph', 'occSn')).toBeUndefined(); // recorded but not graded
    expect(readContextFor(caseOf({ coA: 80 }, { age: '12' })).externalBand!('ceph', 'coA')).toBeUndefined(); // McNamara lengths are adult values
    expect(readContextFor(caseOf({ coA: 80 }, { age: '30', gender: 'male' })).externalBand!('ceph', 'coA')).toMatchObject({ at: 'low' });
    expect(readContextFor(caseOf({})).externalBand!('ceph', 'nonsense')).toBeUndefined();
    expect(readContextFor(caseOf({})).externalBand!('nonsense', 'anb')).toBeUndefined();
  });

  it('follows the norm the specialty’s template edited, the same way the source tool’s own form does', () => {
    const c = caseOf({ fma: 33 }); // above the standard 25 ± 3
    const std = readContextForSpecialty(c, undefined).externalBand!('ceph', 'fma')!;
    expect(std.at).toBe('high');
    // a template with the norm 32 ± 3 for FMA
    const edited = setNorm(startClinical(['teeth', 'ceph', 'orthoAnalysis']), 'ceph', 'fma', { mean: 32, sd: 3 });
    const mine = readContextForSpecialty(c, { clinical: edited }).externalBand!('ceph', 'fma')!;
    expect(mine.at).toBe('normal');
    // the plain reading (no specialty) still uses the standard norm
    expect(readContextFor(c).externalBand!('ceph', 'fma')!.at).toBe('high');
    // and the template's own form of the ceph tool says the same
    expect(readContextForSpecialty(c, { clinical: edited }).externalBand!('ceph', 'fma')!.label).toBeUndefined(); // inside the norm: no band wording
  });
});
