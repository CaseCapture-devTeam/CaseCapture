import { describe, expect, it } from 'vitest';
import { allSpecialties, getSpecialty } from '@/app/stores';
import { blankCase } from './repo';

describe('a new case has no case type', () => {
  it('is empty for every specialty, never the first type of the list', () => {
    const all = allSpecialties();
    expect(all.length).toBeGreaterThan(5);
    for (const sp of all) {
      expect(sp.caseTypes.length, sp.id).toBeGreaterThan(0); // there ARE types to pick from…
      expect(blankCase(sp).casetype, sp.id).toBe(''); // …and none is picked
    }
  });

  it('does not change the rest of a blank case', () => {
    const c = blankCase(getSpecialty('ortho'));
    expect(c.plan.map((r) => r.label)).toEqual(getSpecialty('ortho').plan.map((r) => r.label));
    expect(c.status).toBe('draft');
  });
});
