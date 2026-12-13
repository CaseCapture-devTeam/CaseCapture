import { describe, expect, it } from 'vitest';
import { crowdingSeverity, starterFor, type Growth, type ProblemRef } from './problemTreatments';
import { orthoItem } from '@/features/specialties/widgets/teeth/orthoMouthCatalog';
import { mergeOrthoGrowth, parseOrthoGrowth } from '../orthoGrowth';

/** The names (English) of the items suggested for a problem. */
const names = (p: string | ProblemRef, growth?: Growth, specialty = 'ortho'): string[] => {
  const byValue = new Map<string, string>();
  for (const id of ['twinBlock', 'herbst', 'forsus', 'class2', 'upper4', 'tad', 'orthognathic', 'faceMask', 'bamp', 'reverseTb', 'class3', 'lowerPm', 'lowerIncisor', 'enMasse', 'partial', 'turbos', 'rme', 'quadHelix', 'plate', 'marpe', 'sarpe', 'crossElastics', 'ipr', 'archExpansion', 'none', 'aligners', 'distalTad', 'fours', 'serial', 'maximum', 'closureSliding', 'frenectomy', 'bondedUpper', 'composite', 'reverseCurve', 'postExtrusion', 'incisorIntrusion', 'crib', 'myo', 'biteBlocks', 'molarIntrusion', 'verticalElastics', 'midline', 'asymmetric', 'extractPrimary', 'openSpace', 'exposureClosed', 'autotransplant', 'canineSub', 'implantSpace', 'restorative', 'boltonIpr', 'gingivectomy', 'ent', 'highPull', 'lipEx', 'thumb', 'bead', 'postExtrusion']) {
    const t = orthoItem(id)!;
    byValue.set(`${t.row}|${t.value}`, id);
  }
  return starterFor(specialty, p, growth).map(([row, value]) => byValue.get(`${row}|${value}`) ?? `?${row}|${value}`);
};

describe('the rules that suggest treatments for a problem', () => {
  it('Class II skeletal: growing and adult have their own lists; before the dentist says, they take turns (growing first, each once)', () => {
    expect(names('Class II skeletal', 'growing')).toEqual(['twinBlock', 'herbst', 'forsus', 'class2']);
    expect(names('Class II skeletal', 'adult')).toEqual(['upper4', 'tad', 'class2', 'orthognathic']);
    expect(names('Class II skeletal')).toEqual(['twinBlock', 'upper4', 'herbst', 'tad', 'forsus', 'class2', 'orthognathic']);
  });

  it('Class II never matches Class III (whole words), and the Arabic words work', () => {
    expect(names('Class III skeletal', 'growing')).toEqual(['faceMask', 'bamp', 'reverseTb', 'class3']);
    expect(names('Molar relationship: Class II', 'adult')[0]).toBe('upper4');
    expect(names('الصنف الثاني الهيكلي', 'growing')[0]).toBe('twinBlock');
    expect(names('ازدحام شديد', 'adult')).toEqual(['fours', 'distalTad', 'tad']);
  });

  it('crowding follows its size: the words, the millimetres, or the moderate list when no size can be read', () => {
    expect(crowdingSeverity('Upper crowding')).toBe('moderate');
    expect(crowdingSeverity('Mild crowding')).toBe('mild');
    expect(crowdingSeverity('Upper crowding', 'Upper arch: crowding or spacing 9 mm')).toBe('severe');
    expect(crowdingSeverity('Upper crowding', '3.5 mm')).toBe('mild');
    expect(names('Upper crowding')).toEqual(names('Upper crowding', undefined));
    expect(names('Upper crowding', 'growing')).toEqual(['ipr', 'distalTad', 'fours']);
    expect(names({ text: 'Lower crowding', detail: '2 mm' }, 'adult')).toEqual(['ipr', 'archExpansion', 'none', 'aligners']);
    expect(names({ text: 'Severe crowding' }, 'growing')).toEqual(['fours', 'serial', 'maximum']);
  });

  it('a clinical reading is found by its key as well as by its words', () => {
    expect(names({ text: 'Open bite 3 mm', keys: ['r:orthoAnalysis|openBite'] }, 'adult')).toEqual(['molarIntrusion', 'verticalElastics', 'orthognathic']);
    expect(names({ text: 'Jarabak sum high', keys: ['r:ceph|jarabakSum'] }, 'growing')).toEqual(['highPull', 'biteBlocks', 'molarIntrusion']);
    expect(names('Increased FMA', 'adult')).toEqual(['molarIntrusion', 'biteBlocks']);
    expect(names('Small gonial angle (closed, horizontal form)')).toEqual(['none', 'postExtrusion', 'turbos']);
    expect(names({ text: 'Overjet 7 mm', keys: ['r:orthoAnalysis|overjet'] }, 'growing')).toEqual(['twinBlock', 'class2', 'forsus']);
  });

  it('the rest of the owner list', () => {
    expect(names('Posterior crossbite', 'adult')).toEqual(['marpe', 'sarpe', 'crossElastics']);
    expect(names('Spacing', 'adult')).toEqual(['closureSliding', 'frenectomy', 'bondedUpper', 'composite']);
    expect(names('Spacing', 'growing')).toEqual(['closureSliding', 'frenectomy', 'bondedUpper']);
    expect(names('Mouth breather', 'adult')).toEqual(['ent', 'myo']);
    expect(names('Mouth breather', 'growing')).toEqual(['ent', 'rme', 'myo']);
    expect(names('Impacted canine', 'adult')).toEqual(['exposureClosed', 'openSpace', 'autotransplant']);
    expect(names('Gummy smile', 'adult')).toEqual(['incisorIntrusion', 'gingivectomy', 'orthognathic']);
    expect(names('Midline shift', 'adult')).toEqual(['midline', 'asymmetric', 'distalTad']);
    expect(names('Anterior open bite', 'growing')).toEqual(['crib', 'myo', 'biteBlocks']);
    expect(names('Digit-sucking habit')).toEqual(['thumb', 'bead']);
  });

  it('the clear-aligner specialty shares the rules, and a specialty without rules suggests nothing', () => {
    expect(names('Class II skeletal', 'growing', 'aligner')).toEqual(names('Class II skeletal', 'growing', 'ortho'));
    expect(starterFor('endo', 'Class II skeletal')).toEqual([]);
  });
});

describe('growing or adult, kept in the case', () => {
  it('reads only a clean answer', () => {
    expect(parseOrthoGrowth({ v: 'adult', at: 5 })).toEqual({ v: 'adult', at: 5 });
    expect(parseOrthoGrowth({ v: 'teen', at: 5 })).toBeUndefined();
    expect(parseOrthoGrowth({ v: 'adult' })).toBeUndefined();
    expect(parseOrthoGrowth(null)).toBeUndefined();
  });

  it('two devices keep the answer given later; an answer beats none', () => {
    expect(mergeOrthoGrowth({ v: 'adult', at: 5 }, { v: 'growing', at: 9 })).toEqual({ v: 'growing', at: 9 });
    expect(mergeOrthoGrowth({ v: 'adult', at: 9 }, { v: 'growing', at: 5 })).toEqual({ v: 'adult', at: 9 });
    expect(mergeOrthoGrowth(undefined, { v: 'growing', at: 5 })).toEqual({ v: 'growing', at: 5 });
    expect(mergeOrthoGrowth(undefined, undefined)).toBeUndefined();
  });
});
