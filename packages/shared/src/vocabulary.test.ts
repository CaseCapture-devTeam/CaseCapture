import { describe, expect, it } from 'vitest';
import { VOCABULARY } from './vocabulary';

describe('VOCABULARY', () => {
  it('keeps the shared clinical terms in both languages', () => {
    expect(VOCABULARY.finding.en).toBe('Finding');
    expect(VOCABULARY.findings.en).toBe('Findings');
    expect(VOCABULARY.problem.en).toBe('Problem');
    expect(VOCABULARY.problems.en).toBe('Problems');
    expect(VOCABULARY.treatment.en).toBe('Treatment');
    expect(VOCABULARY.step.en).toBe('Step');
    expect(VOCABULARY.steps.en).toBe('Steps');
    expect(VOCABULARY.important.en).toBe('Important');

    expect(VOCABULARY.finding.ar).toBe('نتيجة');
    expect(VOCABULARY.findings.ar).toBe('النتائج');
    expect(VOCABULARY.problem.ar).toBe('مشكلة');
    expect(VOCABULARY.problems.ar).toBe('المشكلات');
    expect(VOCABULARY.treatment.ar).toBe('العلاج');
    expect(VOCABULARY.step.ar).toBe('خطوة');
    expect(VOCABULARY.steps.ar).toBe('الخطوات');
    expect(VOCABULARY.important.ar).toBe('مهم');
  });
});
