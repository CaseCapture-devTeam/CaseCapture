import { describe, expect, it } from 'vitest';
import { rank } from '@/features/learning/engine';
import { whyField } from '@/features/learning/engine';

const item = (field: string, value: string, count: number) => ({ id: `${field}::${value}`, field, value, count, lastUsed: Date.now(), custom: true, hidden: false, pinned: false });

describe('justification suggestions learn from every treatment in the specialty', () => {
  const items = new Map([
    [`a`, item(whyField('ortho', 'Appliance', 'Braces'), 'Corrects crowding without extractions', 4)],
    [`b`, item(whyField('ortho', 'Extractions', '4s'), 'Creates space for alignment', 2)],
    [`c`, item('ortho|cc', 'My teeth are crooked', 9)],
    [`d`, item(whyField('endo', 'Appliance', 'Braces'), 'Other specialty reason', 7)],
  ]);

  it('offers reasons learned for other options, but never complaints or other specialties', () => {
    const out = rank({ items, pairs: new Map() } as never, whyField('ortho', 'Appliance', 'Aligners'), [], { pool: 'ortho|why.', limit: 8 });
    const values = out.map((s) => s.value);
    expect(values).toContain('Corrects crowding without extractions');
    expect(values).toContain('Creates space for alignment');
    expect(values).not.toContain('My teeth are crooked');
    expect(values).not.toContain('Other specialty reason');
  });
});
