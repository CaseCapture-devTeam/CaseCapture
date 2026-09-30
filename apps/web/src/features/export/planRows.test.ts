import { describe, expect, it } from 'vitest';
import { planDisplayRows } from './planRows';

const plan = (...rows: [string, string[]][]) => rows.map(([label, values], i) => ({ id: `r${i}`, label, values }));

describe('planDisplayRows', () => {
  it('puts the case type right after the diagnosis row', () => {
    const rows = planDisplayRows({ casetype: 'Class II', plan: plan(['Diagnosis', ['Crowding']], ['Appliance', ['Braces']]) }, 'Case type');
    expect(rows.map((r) => r.label)).toEqual(['Diagnosis', 'Case type', 'Appliance']);
    expect(rows[1]).toMatchObject({ values: ['Class II'], caseType: true });
  });

  it('puts it first when there is no diagnosis row', () => {
    const rows = planDisplayRows({ casetype: 'Class II', plan: plan(['Appliance', ['Braces']]) }, 'Case type');
    expect(rows.map((r) => r.label)).toEqual(['Case type', 'Appliance']);
  });

  it('finds an Arabic diagnosis row and uses the label it is given', () => {
    const rows = planDisplayRows({ casetype: 'الفئة الثانية', plan: plan(['الجهاز', ['تقويم']], ['التشخيص', ['ازدحام']]) }, 'نوع الحالة');
    expect(rows.map((r) => r.label)).toEqual(['الجهاز', 'التشخيص', 'نوع الحالة']);
  });

  it('skips label-less rows and leaves the case type out when the case has none', () => {
    const rows = planDisplayRows({ casetype: '  ', plan: plan(['', ['x']], ['Diagnosis', []]) }, 'Case type');
    expect(rows.map((r) => r.label)).toEqual(['Diagnosis']);
  });

  it('keeps the case type row when empty rows are dropped, and places it by the full plan', () => {
    const rows = planDisplayRows({ casetype: 'Class II', plan: plan(['Diagnosis', []], ['Appliance', ['Braces']]) }, 'Case type', { dropEmpty: true });
    expect(rows.map((r) => r.label)).toEqual(['Case type', 'Appliance']);
  });
});
