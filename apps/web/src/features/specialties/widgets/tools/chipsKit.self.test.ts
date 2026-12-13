import { describe, expect, it } from 'vitest';
import { both, type WidgetSchema } from '../schema';
import { expectBothLanguages, isTranslatable } from './chipsKit.testkit';

const schema = (label: ReturnType<typeof both>): WidgetSchema => ({
  id: 'toy',
  version: 1,
  title: both('Toy', 'لعبة'),
  slideTitle: both('Toy', 'لعبة'),
  sections: [{ id: 's', title: both('S', 'س'), fields: [{ kind: 'number', key: 'a', label, min: 0, max: 10, decimals: 0, bands: [{ at: 'high', label: both('Above the usual range', 'فوق المعدل المعتاد') }], norm: { mean: 4, sd: 1 } }] }],
});

describe('the helper that checks both languages really checks the Arabic', () => {
  it('passes when the label is written in Arabic', () => {
    expect(() => expectBothLanguages(schema(both('Overall opening', 'الفتح الكلي')), { a: 9 })).not.toThrow();
  });

  it('fails when the Arabic label is a copy of the English one', () => {
    expect(() => expectBothLanguages(schema(both('Overall opening', 'Overall opening')), { a: 9 })).toThrow(/copy of the English/);
  });

  it('lets an abbreviation or a name stand as it is', () => {
    expect(isTranslatable('SNA')).toBe(false);
    expect(isTranslatable('Tanaka–Johnston')).toBe(false);
    expect(isTranslatable('Overall opening')).toBe(true);
    expect(() => expectBothLanguages(schema(both('SNA', 'SNA')), { a: 9 })).not.toThrow();
  });
});
