import { describe, expect, it } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { planNamer, planOptionsNamed, suggestStepTeeth, teethWrittenIn } from './suggestStepTeeth';

const chart = (system: 'FDI' | 'Universal' | 'Palmer') => ({ teeth: { formatVersion: 1, system, dentition: 'permanent', teeth: {} } });
const caseOf = (system: 'FDI' | 'Universal' | 'Palmer' = 'FDI', widgets: Record<string, unknown> = {}): Pick<CaseRecord, 'widgets' | 'specialty'> => ({ specialty: 'general', widgets: { ...chart(system), ...widgets } });
const plan = (teeth: Record<string, string[]>) => ({ teethPlan: { formatVersion: 1, teeth: Object.fromEntries(Object.entries(teeth).map(([f, p]) => [f, { plan: p }])) } });

describe('suggestStepTeeth: tooth numbers written in the step (FDI)', () => {
  it('reads lists, "and", brackets, "#" and "tooth"', () => {
    expect(suggestStepTeeth('Extract 18, 28', caseOf())).toEqual(['18', '28']);
    expect(suggestStepTeeth('Crowns 16 and 26', caseOf())).toEqual(['16', '26']);
    expect(suggestStepTeeth('Fill (36) then #46', caseOf())).toEqual(['46', '36']);
    expect(suggestStepTeeth('Tooth 11 composite', caseOf())).toEqual(['11']);
    expect(suggestStepTeeth('16,26', caseOf())).toEqual(['16', '26']);
    expect(suggestStepTeeth('Fill 16/26', caseOf())).toEqual(['16', '26']);
  });

  it('returns them in chart order (upper right to upper left, then lower right to lower left), each once, primary teeth included', () => {
    expect(suggestStepTeeth('Pulpotomy 85, 55 and 16, 16, 46', caseOf())).toEqual(['16', '46', '55', '85']);
  });

  it('never expands a range and never guesses its ends', () => {
    expect(suggestStepTeeth('Veneers 13-23', caseOf())).toEqual([]);
    expect(suggestStepTeeth('Veneers 13 – 23', caseOf('FDI'))).toEqual(['13', '23']); // spaced out: two numbers written, still no tooth in between
    expect(suggestStepTeeth('Veneers 13 – 23', caseOf('FDI'))).not.toContain('11');
  });

  it('ignores numbers that are not teeth', () => {
    for (const text of ['2 visits', 'Review after 3 mm of gain', 'Use 0.5% chlorhexidine', 'Wait 12 weeks', 'Check in 18 months', 'Appointment at 14:30', 'On 2026-10-14', 'On 12/10/2026', 'Week 12', 'Phase 11', 'Dose 16 mg', 'Class II 36x', 'Step 21 of 30', '1.5 mm', '12,5 mm', '2026', 'T16', '16th visit', 'Take 14 photos', 'After 11 days', '12 visits', '21 %', '٣ أشهر', 'بعد ١٢ أسبوع', 'لمدة ١٤ يوم']) {
      expect(suggestStepTeeth(text, caseOf()), text).toEqual([]);
    }
  });

  it('ignores a number that is not a valid tooth in the system', () => {
    expect(suggestStepTeeth('Extract 19, 29, 49, 10, 99', caseOf())).toEqual([]);
    expect(suggestStepTeeth('Fill 9 and 6', caseOf())).toEqual([]);
  });

  it('reads Arabic text and Arabic-Indic digits', () => {
    expect(suggestStepTeeth('خلع السن ١٦ و ٢٦', caseOf())).toEqual(['16', '26']);
    expect(suggestStepTeeth('تاج على ٣٦،٣٧', caseOf())).toEqual(['36', '37']);
    expect(suggestStepTeeth('حشو الأسنان ١١ و١٢', caseOf())).toEqual(['12', '11']);
  });

  it('does nothing for an empty or number-free step', () => {
    expect(suggestStepTeeth('', caseOf())).toEqual([]);
    expect(suggestStepTeeth('   ', caseOf())).toEqual([]);
    expect(suggestStepTeeth('Final polish', caseOf())).toEqual([]);
  });
});

describe('suggestStepTeeth: Universal', () => {
  it('needs the "#" or the word "tooth"; a bare number is far more often a count', () => {
    expect(suggestStepTeeth('Crown #3', caseOf('Universal'))).toEqual(['16']);
    expect(suggestStepTeeth('Extract #1, #16 and #17', caseOf('Universal'))).toEqual(['18', '28', '38']);
    expect(suggestStepTeeth('Fill teeth 3, 14 and 19', caseOf('Universal'))).toEqual(['16', '26', '36']);
    expect(suggestStepTeeth('Tooth 30 inlay', caseOf('Universal'))).toEqual(['46']);
    expect(suggestStepTeeth('Pulpotomy tooth A, B', caseOf('Universal'))).toEqual(['55', '54']);
    expect(suggestStepTeeth('2 visits', caseOf('Universal'))).toEqual([]);
    expect(suggestStepTeeth('3 mm', caseOf('Universal'))).toEqual([]);
    expect(suggestStepTeeth('Fill 3', caseOf('Universal'))).toEqual([]);
  });

  it('does not read FDI numbers or decimals, and stops at a unit', () => {
    expect(suggestStepTeeth('Extract 18, 28', caseOf('Universal'))).toEqual([]);
    expect(suggestStepTeeth('Tooth 33', caseOf('Universal'))).toEqual([]);
    expect(suggestStepTeeth('Tooth 3 mm', caseOf('Universal'))).toEqual([]);
    expect(suggestStepTeeth('#0.5%', caseOf('Universal'))).toEqual([]);
    expect(suggestStepTeeth('Visit #2026-10-14', caseOf('Universal'))).toEqual([]);
  });

  it('reads Arabic anchors', () => {
    expect(suggestStepTeeth('خلع السن ٣ و ١٤', caseOf('Universal'))).toEqual(['16', '26']);
    expect(suggestStepTeeth('تاج على ضرس #30', caseOf('Universal'))).toEqual(['46']);
  });
});

describe('suggestStepTeeth: Palmer', () => {
  it('reads a quadrant and a position', () => {
    expect(suggestStepTeeth('Crown UR6 and ul2', caseOf('Palmer'))).toEqual(['16', '22']);
    expect(suggestStepTeeth('Pulpotomy LRE, LLD', caseOf('Palmer'))).toEqual(['85', '74']);
    expect(suggestStepTeeth('Extract UR 8', caseOf('Palmer'))).toEqual(['18']);
  });

  it('does not read FDI numbers, or words that merely start with a quadrant', () => {
    expect(suggestStepTeeth('Extract 18, 28', caseOf('Palmer'))).toEqual([]);
    expect(suggestStepTeeth('Fill ULTRA 6', caseOf('Palmer'))).toEqual([]);
    expect(suggestStepTeeth('UR9', caseOf('Palmer'))).toEqual([]);
  });

  it('an FDI case does not read Palmer', () => {
    expect(suggestStepTeeth('Crown UR6', caseOf('FDI'))).toEqual([]);
  });
});

describe('suggestStepTeeth: the plan chart options the step names', () => {
  const widgets = plan({ '18': ['extraction.surgical'], '28': ['extraction.surgical'], '14': ['extraction.simple'], '16': ['crown'], '26': ['crown.zirconia'], '36': ['rct'], '11': ['other'] });

  it('a root named in the step brings the teeth of every option under it', () => {
    expect(suggestStepTeeth('Extractions', caseOf('FDI', widgets))).toEqual(['18', '14', '28']);
    expect(suggestStepTeeth('Place crown', caseOf('FDI', widgets))).toEqual(['16', '26']);
    expect(suggestStepTeeth('Root canal', caseOf('FDI', widgets))).toEqual(['36']);
  });

  it('a branch named in the step brings only that branch', () => {
    expect(suggestStepTeeth('Surgical extraction', caseOf('FDI', widgets))).toEqual(['18', '28']);
    expect(suggestStepTeeth('Simple extraction', caseOf('FDI', widgets))).toEqual(['14']);
  });

  it('reads the Arabic names', () => {
    expect(suggestStepTeeth('خلع الأسنان', caseOf('FDI', widgets))).toEqual(['18', '14', '28']);
    expect(suggestStepTeeth('تركيب التاج', caseOf('FDI', widgets))).toEqual(['16', '26']);
  });

  it('adds the teeth written in the step to those of the options', () => {
    expect(suggestStepTeeth('Crown 46', caseOf('FDI', widgets))).toEqual(['16', '26', '46']);
  });

  it('names nothing that is not in the chart, and never matches "Other"', () => {
    expect(suggestStepTeeth('Implant', caseOf('FDI', widgets))).toEqual([]);
    expect(suggestStepTeeth('Other treatment', caseOf('FDI', widgets))).toEqual([]);
    expect(suggestStepTeeth('Crowning', caseOf('FDI', widgets))).toEqual([]);
    expect(suggestStepTeeth('Extractions', caseOf('FDI'))).toEqual([]);
  });
});

describe('planNamer: the plan read once, then many step texts (issue #17)', () => {
  const c = caseOf('FDI', plan({ '18': ['extraction.surgical'], '28': ['extraction.surgical'], '14': ['extraction.simple'], '16': ['crown'], '26': ['crown.zirconia'], '36': ['rct'], '11': ['other'] }));
  const tree = treeFor(c);
  const p = parseToothPlan(c.widgets?.teethPlan, tree);
  const texts = ['Extractions', 'Simple extraction', 'Surgical extraction 18', 'Place crown', 'Crown · zirconia', 'Root canal', 'خلع الأسنان', 'تركيب التاج', 'Other treatment', 'Implant', 'Crowning', '', 'Review in 3 months'];

  it('one reader answers many step texts the same way the single call does', () => {
    const name = planNamer(p, tree);
    expect(name('Extractions')).toEqual(['extraction.simple', 'extraction.surgical']);
    expect(name('Simple extraction')).toEqual(['extraction.simple']);
    expect(name('Place crown')).toEqual(['crown', 'crown.zirconia']);
    expect(name('Root canal')).toEqual(['rct']);
    expect(name('تركيب التاج')).toEqual(['crown', 'crown.zirconia']);
    for (const none of ['Other treatment', 'Implant', 'Crowning', '', 'Review in 3 months']) expect(name(none)).toEqual([]);
    for (const t of texts) expect(name(t)).toEqual(planOptionsNamed(t, p, tree));
  });

  it('a plan with nothing in it names nothing', () => {
    const empty = parseToothPlan(undefined, tree);
    expect(planNamer(empty, tree)('Extractions')).toEqual([]);
  });
});

describe('teethWrittenIn', () => {
  it('keeps the order the numbers were written in', () => {
    expect(teethWrittenIn('26 then 16', 'FDI')).toEqual(['26', '16']);
  });
});
