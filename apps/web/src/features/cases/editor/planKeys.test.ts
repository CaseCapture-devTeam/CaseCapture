import { describe, expect, it } from 'vitest';
import { planLearnKeys } from './planKeys';

const presets = ['Diagnosis', 'Appliance'];

describe('planLearnKeys', () => {
  it('keys a preset row by the preset label', () => {
    const k = planLearnKeys('ortho', presets, { label: 'appliance ' }, 1);
    expect(k.field).toBe('ortho|plan.appliance');
    expect(k.alsoFields).toEqual([]);
    expect(k.matchedPreset).toBe('Appliance');
  });

  it('keeps the preset key while the row is being renamed, and still reads the label-based key', () => {
    const k = planLearnKeys('ortho', presets, { label: 'Appliance for growth' }, 1, 'Appliance');
    expect(k.field).toBe('ortho|plan.appliance');
    expect(k.alsoFields).toEqual(['ortho|plan.appliance for growth']);
  });

  it('keys a custom row by its own name, or by position while the name is empty', () => {
    expect(planLearnKeys('ortho', presets, { label: 'Retention' }, 2).field).toBe('ortho|plan.retention');
    expect(planLearnKeys('ortho', presets, { label: '  ' }, 3).field).toBe('ortho|plan.row-3');
  });
});
