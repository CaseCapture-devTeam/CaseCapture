import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { interpret, parseWidgetData, type Field, type FieldStatus } from '../schema';
import { SMILE_SCHEMA } from './smileDesign.tool';
import { chipProblems, chipTexts, expectBothLanguages, readField } from './chipsKit.testkit';
import { FACE_SCHEMA, tool } from './faceAnalysis.tool';

const read = (key: string, value: unknown) => readField(FACE_SCHEMA, { [key]: value }, key);
const pagesOf = (data: unknown, lang: 'en' | 'ar' = 'en') => {
  const c = blankCase(getSpecialty('cosmetic'));
  c.output = { ...c.output, lang };
  return tool.def.pages!(data, { c });
};
const allKeys = (fields: readonly Field[]): string[] => fields.flatMap((f) => (f.kind === 'repeat' ? [f.key, ...allKeys(f.fields)] : [f.key]));

describe('incisal plane cant (Kokich 1999): 1 mm for dentists, 3 mm for lay people', () => {
  it('every edge on both sides', () => {
    const rows: [number, string, FieldStatus][] = [
      [0, 'Under 1 mm: below the level dentists noticed', 'normal'],
      [0.5, 'Under 1 mm: below the level dentists noticed', 'normal'],
      [1, '1 mm or more: dentists rated this cant less attractive', 'high'],
      [2.5, '1 mm or more: dentists rated this cant less attractive', 'high'],
      [3, '3 mm or more: lay people also noticed this cant', 'flag'],
      [6, '3 mm or more: lay people also noticed this cant', 'flag'],
    ];
    for (const [v, label, status] of rows) expect([read('incisalCant', v).interpretation?.en, read('incisalCant', v).status], `${v}`).toEqual([label, status]);
    expect(parseWidgetData(FACE_SCHEMA, { incisalCant: 11 }).incisalCant).toBeUndefined();
  });

  it('a cant suggests the uneven smile line chip and the level incisal edges plan, only from 1 mm', () => {
    expect(chipTexts(FACE_SCHEMA, { incisalCant: 0.5 }, 'cosmetic')).toEqual([]);
    expect(chipTexts(FACE_SCHEMA, { incisalCant: 1 }, 'cosmetic')).toEqual(['problem: Uneven smile line', 'plan: Level incisal edges']);
    expect(chipTexts(FACE_SCHEMA, { cantRelation: 'rightLower' }, 'cosmetic')).toEqual(['problem: Uneven smile line', 'plan: Level incisal edges']);
    expect(chipTexts(FACE_SCHEMA, { cantRelation: 'parallel' }, 'cosmetic')).toEqual([]);
  });

  it('parallel and level are the expected answers; a tilt is flagged', () => {
    expect(read('cantRelation', 'parallel').status).toBe('normal');
    expect(read('cantRelation', 'leftLower').status).toBe('flag');
    expect(read('ipLine', 'level').status).toBe('normal');
    expect(read('ipLine', 'rightLow').status).toBe('flag');
  });
});

describe('soft-tissue facial convexity: 12 ± 4°', () => {
  it('flatter below 8°, more convex above 16°, each edge on both sides', () => {
    const rows: [number, string | undefined, FieldStatus][] = [
      [7, 'Flatter than the norm: straight or concave profile', 'low'],
      [8, undefined, 'normal'],
      [12, undefined, 'normal'],
      [16, undefined, 'normal'],
      [17, 'More convex than the norm', 'high'],
      [-5, 'Flatter than the norm: straight or concave profile', 'low'],
    ];
    for (const [v, label, status] of rows) expect([read('convexity', v).interpretation?.en, read('convexity', v).status], `${v}`).toEqual([label, status]);
    expect(read('convexity', 12).normText).toBe('12 ± 4°');
  });
});

describe('facial thirds and lip proportions are shown as shares, with no limit applied', () => {
  it('each third as a share of the face height', () => {
    const r = interpret(FACE_SCHEMA, { upperThird: 60, middleThird: 60, lowerThird: 60 }).fields;
    expect([r.upperPct.value, r.middlePct.value, r.lowerPct.value]).toEqual([33, 33, 33]);
    const long = interpret(FACE_SCHEMA, { upperThird: 55, middleThird: 60, lowerThird: 85 }).fields;
    expect([long.upperPct.value, long.middlePct.value, long.lowerPct.value]).toEqual([28, 30, 43]);
    expect(long.lowerPct.status).toBe('none');
  });

  it('nothing is worked out until all three are measured; the shares are never stored', () => {
    expect(interpret(FACE_SCHEMA, { upperThird: 60, middleThird: 60 }).fields.upperPct.filled).toBe(false);
    expect('upperPct' in parseWidgetData(FACE_SCHEMA, { upperPct: 30, upperThird: 60, middleThird: 60, lowerThird: 60 })).toBe(false);
  });

  it('the upper lip as a share of the lower third (one part to two is about 33%)', () => {
    expect(interpret(FACE_SCHEMA, { upperLip: 20, lowerLipChin: 40 }).fields.upperLipShare.value).toBe(33);
    expect(interpret(FACE_SCHEMA, { upperLip: 24, lowerLipChin: 36 }).fields.upperLipShare.value).toBe(40);
    expect(interpret(FACE_SCHEMA, { upperLip: 24 }).fields.upperLipShare.filled).toBe(false);
  });
});

describe('it complements the smile design record and does not repeat it', () => {
  it('shares no field key with smileDesign', () => {
    const smile = new Set(allKeys(SMILE_SCHEMA.sections.flatMap((s) => s.fields)));
    const shared = allKeys(FACE_SCHEMA.sections.flatMap((s) => s.fields)).filter((k) => smile.has(k));
    expect(shared).toEqual([]);
  });

  it('the midline here is only the side; the size stays in smileDesign', () => {
    expect(FACE_SCHEMA.sections.flatMap((s) => s.fields).some((f) => f.kind === 'number' && /midline/i.test(f.label.en))).toBe(false);
    expect(read('midlineSide', 'aligned').status).toBe('normal');
    expect(read('midlineSide', 'left').status).toBe('none');
  });
});

describe('the slides and chips', () => {
  const full = {
    ipLine: 'rightLow', cantRelation: 'rightLower', incisalCant: 2, midlineSide: 'left',
    upperThird: 58, middleThird: 62, lowerThird: 70, upperLip: 20, lowerLipChin: 48,
    profile: 'convex', convexity: 18, lipsRest: 'strained',
    lipMobility: 8.5, smileArc: 'flat', smileTeeth: 10,
  };

  it('a short record is one page, a full one is split into readable pages', () => {
    expect(pagesOf({ incisalCant: 2, profile: 'straight' })).toHaveLength(1);
    const pages = pagesOf(full);
    expect(pages.length).toBeGreaterThanOrEqual(1);
    for (const p of pages) expect(p.table.rows.length).toBeLessThanOrEqual(16);
    const text = JSON.stringify(pages.map((p) => p.table.rows));
    for (const needle of ['Incisal plane cant', '1 mm or more: dentists rated this cant less attractive', 'Soft-tissue facial convexity', 'More convex than the norm', 'Smile arc']) expect(text, needle).toContain(needle);
    expectBothLanguages(FACE_SCHEMA, full);
  });

  it('every chip has a place in the cosmetic specialty and is one of its presets', () => {
    expect(chipProblems(FACE_SCHEMA, full, 'cosmetic')).toEqual([]);
  });

  it('is listed for cosmetic dentistry together with the tooth chart', () => {
    expect(getSpecialty('cosmetic').widgets).toEqual(['teeth', 'shade', 'smileDesign', 'faceAnalysis', 'teethPlan']);
    expect(tool.norms!.rows.every((r) => r.source)).toBe(true);
  });
});
