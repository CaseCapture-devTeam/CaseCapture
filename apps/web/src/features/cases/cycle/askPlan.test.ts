import { describe, expect, it } from 'vitest';
import { planTeeth } from './askPlan';

const MOUTH = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28', '48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];

describe('planTeeth: the teeth that "Choose a treatment" of a row opens the pop-up on', () => {
  it('a group is taken as a whole, even when part of it is planned', () => {
    expect(planTeeth({ teeth: MOUTH, unplannedTeeth: ['16'] }, 'permanent')).toEqual(MOUTH);
  });

  it('otherwise only the teeth that still need a plan', () => {
    expect(planTeeth({ teeth: ['16', '26', '36'], unplannedTeeth: ['26', '36'] }, 'permanent')).toEqual(['26', '36']);
  });

  it('leaves out teeth a choice is already waiting on, from a list but never from a group', () => {
    expect(planTeeth({ teeth: ['16', '26', '36'], unplannedTeeth: ['16', '26', '36'] }, 'permanent', ['16'])).toEqual(['26', '36']);
    expect(planTeeth({ teeth: MOUTH, unplannedTeeth: MOUTH }, 'permanent', ['16'])).toEqual(MOUTH);
  });
});
