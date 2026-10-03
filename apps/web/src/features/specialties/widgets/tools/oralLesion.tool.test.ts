import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { interpret, parseWidgetData, toTable } from '../schema';
import { chipProblems, chipTexts, expectBothLanguages } from './chipsKit.testkit';
import { LESION_SCHEMA, proposeReferral, tool, urgentReasons } from './oralLesion.tool';

const one = (g: Record<string, unknown>) => ({ lesions: [{ id: 'a', ...g }] });
const first = (g: Record<string, unknown>) => interpret(LESION_SCHEMA, one(g)).groups.lesions[0];
const pagesOf = (data: unknown, lang: 'en' | 'ar' = 'en') => {
  const c = blankCase(getSpecialty('oralmed'));
  c.output = { ...c.output, lang };
  return tool.def.pages!(data, { c });
};

describe('how long it has been there: more than 3 weeks', () => {
  it('3 weeks or less is normal, more than 3 weeks needs follow-up, biopsy or referral — both sides of the edge', () => {
    const w = (n: number) => first({ durationWeeks: n }).fields.durationWeeks;
    expect(w(1)).toMatchObject({ status: 'normal', interpretation: { en: '3 weeks or less' } });
    expect(w(3)).toMatchObject({ status: 'normal' });
    expect(w(4)).toMatchObject({ status: 'high', interpretation: { en: expect.stringContaining('More than 3 weeks') } });
    expect(w(200)).toMatchObject({ status: 'high' });
    expect(parseWidgetData(LESION_SCHEMA, one({ durationWeeks: 2000 })).lesions).toEqual([{ id: 'a', _flagged: { durationWeeks: 2000 } }]); // kept aside, never lost
  });
});

describe('the referral flag the app proposes (the dentist confirms)', () => {
  it('a red or a mixed red-white patch is urgent', () => {
    expect(proposeReferral({ colour: ['red'] })).toMatchObject({ value: 'urgent' });
    expect(proposeReferral({ colour: ['white', 'mixed'] })).toMatchObject({ value: 'urgent' });
    expect(proposeReferral({ colour: ['white'] })).toBeUndefined();
    expect(proposeReferral({ colour: ['white', 'pigmented', 'normal', 'yellow'] })).toBeUndefined();
  });

  it('an ulcer is urgent only when it has been there more than 3 weeks', () => {
    expect(proposeReferral({ surface: ['ulcer'], durationWeeks: 4 })).toMatchObject({ value: 'urgent' });
    expect(proposeReferral({ surface: ['ulcer'], durationWeeks: 3 })).toBeUndefined();
    expect(proposeReferral({ surface: ['ulcer'] })).toBeUndefined();
    expect(proposeReferral({ surface: ['erosion'], durationWeeks: 10 })).toMatchObject({ value: 'specialist' }); // not an ulcer, but over 3 weeks
  });

  it('induration is urgent; so are severe dysplasia, high-grade dysplasia and carcinoma', () => {
    expect(proposeReferral({ consistency: 'indurated' })).toMatchObject({ value: 'urgent' });
    expect(proposeReferral({ consistency: 'firm' })).toBeUndefined();
    for (const h of ['severe', 'highGrade', 'carcinoma']) expect(proposeReferral({ histology: h }), h).toMatchObject({ value: 'urgent' });
    for (const h of ['noDysplasia', 'other', 'pending']) expect(proposeReferral({ histology: h }), h).toBeUndefined();
  });

  it('a specialist opinion or biopsy for a lesion over 3 weeks, a potentially malignant disorder type, or lesser dysplasia', () => {
    expect(proposeReferral({ durationWeeks: 4 })).toMatchObject({ value: 'specialist' });
    expect(proposeReferral({ durationWeeks: 3 })).toBeUndefined();
    expect(proposeReferral({ opmdType: 'olp' })).toMatchObject({ value: 'specialist' });
    expect(proposeReferral({ opmdType: 'none' })).toBeUndefined();
    expect(proposeReferral({ opmdType: 'unsure' })).toBeUndefined();
    for (const h of ['mild', 'moderate', 'lowGrade']) expect(proposeReferral({ histology: h }), h).toMatchObject({ value: 'specialist' });
  });

  it('an erythroplakia type is urgent whatever the colour ticks say; proliferative verrucous leukoplakia stays a specialist opinion (an owner question)', () => {
    for (const colour of [undefined, ['white'], ['pigmented'], ['red'], ['normal']]) {
      expect(proposeReferral({ opmdType: 'erythroplakia', colour }), String(colour)).toMatchObject({ value: 'urgent' });
    }
    const r = proposeReferral({ opmdType: 'erythroplakia', colour: ['white'] })!.reason;
    expect(r.en).toContain('erythroplakia');
    expect(r.ar).toMatch(/[؀-ۿ]/);
    expect(proposeReferral({ opmdType: 'pvl' })).toMatchObject({ value: 'specialist' });
    expect(tool.norms!.confirm!.some((c) => c.item === 'Proliferative verrucous leukoplakia')).toBe(true);
  });

  it('urgent wins over specialist, and every reason is named in both languages', () => {
    const x = { colour: ['mixed'], surface: ['ulcer'], durationWeeks: 8, consistency: 'indurated', histology: 'severe', opmdType: 'leukoplakia' };
    expect(proposeReferral(x)).toMatchObject({ value: 'urgent' });
    const reasons = urgentReasons(x);
    expect(reasons).toHaveLength(4); // the type here is leukoplakia: only erythroplakia adds a reason of its own
    const r = proposeReferral(x)!.reason;
    expect(r.en).toContain('red or mixed red and white patch');
    expect(r.en).toContain('an ulcer present for more than 3 weeks');
    expect(r.en).toContain('induration');
    expect(r.en).toContain('severe or high-grade dysplasia');
    expect(r.ar).toMatch(/[؀-ۿ]/);
  });

  it('nothing is proposed for an empty lesion, and the suggestion is never stored by itself', () => {
    expect(proposeReferral({})).toBeUndefined();
    const r = first({ colour: ['red'] }).fields.referral;
    expect(r).toMatchObject({ filled: false, proposal: { suggested: { value: 'urgent' } } });
    const accepted = first({ colour: ['red'], referral: { value: 'urgent', decision: 'accepted', suggested: 'urgent' } }).fields.referral;
    expect(accepted).toMatchObject({ filled: true, value: 'urgent', status: 'flag', proposal: { decision: 'accepted', differs: false } });
    const overridden = first({ colour: ['red'], referral: { value: 'none', decision: 'overridden', suggested: 'urgent' } }).fields.referral;
    expect(overridden).toMatchObject({ value: 'none', status: 'normal', proposal: { differs: true } });
  });

  it('only the dentist’s choice gives the referral chip and prints on the slide', () => {
    expect(chipTexts(LESION_SCHEMA, one({ colour: ['red'] }), 'oralmed')).toEqual(['problem: Red lesion']);
    expect(chipTexts(LESION_SCHEMA, one({ colour: ['red'], referral: { value: 'urgent', decision: 'accepted', suggested: 'urgent' } }), 'oralmed')).toEqual(['problem: Red lesion', 'plan: Specialist referral']);
    expect(JSON.stringify(toTable(LESION_SCHEMA, one({ colour: ['red'] }), 'en').rows)).not.toContain('Urgent referral');
    const table = JSON.stringify(toTable(LESION_SCHEMA, one({ colour: ['red'], referral: { value: 'urgent', decision: 'chosen' } }), 'en').rows);
    expect(table).toContain('Urgent referral (possible cancer)');
  });
});

describe('the potentially malignant disorder list (WHO Collaborating Centre 2021)', () => {
  const field = LESION_SCHEMA.sections[0].fields[0];
  const opmd = (field.kind === 'repeat' ? field.fields : []).find((f) => f.key === 'opmdType');

  it('has the disorders of the consensus and not the ones it excluded', () => {
    expect(opmd?.kind).toBe('select');
    if (opmd?.kind !== 'select') return;
    const values = opmd.options.map((o) => o.value);
    for (const v of ['leukoplakia', 'pvl', 'erythroplakia', 'olp', 'oll', 'osmf', 'actinic', 'reverseSmoking', 'lupus', 'dyskeratosis', 'gvhd']) expect(values, v).toContain(v);
    expect(values.join(' ')).not.toMatch(/candid|verrucous hyperplasia|epidermolysis/i);
    expect(opmd.options.map((o) => o.label.en).join(' ')).not.toMatch(/candid|epidermolysis/i);
    expect(opmd.source).toContain('Warnakulasuriya');
    expect(opmd.source).toContain('odi.13704');
  });

  it('every disorder type is flagged, “not a potentially malignant disorder” is the expected answer', () => {
    expect(first({ opmdType: 'none' }).fields.opmdType.status).toBe('normal');
    for (const v of ['leukoplakia', 'pvl', 'olp', 'actinic']) expect(first({ opmdType: v }).fields.opmdType.status, v).toBe('flag');
    expect(first({ opmdType: 'unsure' }).fields.opmdType.status).toBe('none');
  });

  it('leukoplakia and lichen planus give the specialty’s own differential and working-diagnosis chips', () => {
    expect(chipTexts(LESION_SCHEMA, one({ opmdType: 'leukoplakia' }), 'oralmed')).toEqual(['problem: Leukoplakia', 'plan: Leukoplakia']);
    expect(chipTexts(LESION_SCHEMA, one({ opmdType: 'olp' }), 'oralmed')).toEqual(['problem: Lichen planus', 'plan: Oral lichen planus']);
  });
});

describe('histopathology and biopsy', () => {
  it('offers the three-grade and the two-grade dysplasia systems, and flags severe, high-grade and carcinoma', () => {
    const h = (v: string) => first({ histology: v }).fields.histology.status;
    expect(['mild', 'moderate', 'lowGrade', 'pending', 'other'].map(h)).toEqual(['none', 'none', 'none', 'none', 'none']);
    expect(['severe', 'highGrade', 'carcinoma'].map(h)).toEqual(['flag', 'flag', 'flag']);
    expect(h('noDysplasia')).toBe('normal');
  });

  it('the biopsy type suggests the specialty’s own investigation chips', () => {
    expect(chipTexts(LESION_SCHEMA, one({ biopsy: 'incisional' }), 'oralmed')).toEqual(['plan: Incisional biopsy']);
    expect(chipTexts(LESION_SCHEMA, one({ biopsy: 'excisional' }), 'oralmed')).toEqual(['plan: Excisional biopsy']);
    expect(chipTexts(LESION_SCHEMA, one({ biopsy: 'planned' }), 'oralmed')).toEqual([]);
  });
});

describe('the lesion record, its slides and its chips', () => {
  const data = {
    lesions: [
      { id: 'a', site: 'lateralTongue', side: 'left', sizeMm: 14, sizeMm2: 9, count: 1, colour: ['red', 'white'], surface: ['rough'], border: 'ill', consistency: 'indurated', durationWeeks: 8, pain: 4, habits: ['smoking', 'betel'], provisionalDx: 'Erythroleukoplakia', opmdType: 'leukoplakia', biopsy: 'incisional', histology: 'moderate', referral: { value: 'urgent', decision: 'accepted', suggested: 'urgent' } },
      { id: 'b', site: 'buccal', side: 'right', sizeMm: 6, colour: ['white'], surface: ['smooth'], border: 'well', consistency: 'soft', durationWeeks: 2, habits: ['none'] },
    ],
  };

  it('every lesion is a slide of its own with its measurements, flagged readings and referral', () => {
    const pages = pagesOf(data);
    expect(pages.map((p) => p.suffix)).toEqual(['Lesion 1: Tongue, side', 'Lesion 2: Buccal mucosa']);
    const first = JSON.stringify(pages[0].table.rows);
    for (const needle of ['Largest diameter', '14 mm', 'Red, White', 'Indurated (hard, infiltrating)', 'More than 3 weeks', 'Smoked tobacco, Betel quid or areca nut', 'Moderate dysplasia', 'Urgent referral (possible cancer)', 'Erythroleukoplakia']) expect(first, needle).toContain(needle);
    expect(pagesOf(data, 'ar').map((p) => p.suffix)[0]).toBe('الآفة 1: اللسان، الحافة الجانبية');
    expectBothLanguages(LESION_SCHEMA, data);
    // red cells for the flagged readings
    expect(pages[0].table.rows.some((r) => r.some((c) => typeof c === 'object' && 'flag' in c && c.flag))).toBe(true);
  });

  it('the first lesion’s chips come from its own findings; every chip has a place and copies the specialty’s presets', () => {
    expect(chipProblems(LESION_SCHEMA, data, 'oralmed')).toEqual([]);
    const chips = chipTexts(LESION_SCHEMA, data, 'oralmed');
    for (const c of ['problem: Lateral tongue', 'problem: Red lesion', 'problem: White lesion', 'problem: Indurated', 'problem: Ill-defined', 'problem: Smoking', 'problem: Betel / areca', 'plan: Incisional biopsy', 'plan: Specialist referral', 'problem: Buccal mucosa', 'problem: Well-defined']) expect(chips, c).toContain(c);
  });

  it('keeps unknown keys and unusable values, and an empty lesion is no slide', () => {
    const parsed = parseWidgetData(LESION_SCHEMA, { lesions: [{ id: 'z', site: 'lateralTongue', futureKey: 'x', colour: ['white', 'purple'] }] });
    const g = (parsed.lesions as Record<string, unknown>[])[0];
    expect(g.futureKey).toBe('x');
    expect(g.colour).toEqual(['white']);
    expect(g._flagged).toMatchObject({ colour: ['purple'] });
    expect(pagesOf({ lesions: [{ id: 'x' }] })).toEqual([]);
  });

  it('is listed for oral medicine next to the medical risk record, with sources for every measure', () => {
    expect(getSpecialty('oralmed').widgets).toEqual(['medicalRisk', 'oralLesion']);
    expect(tool.norms!.rows.every((r) => r.source)).toBe(true);
    expect(tool.norms!.confirm!.some((c) => /dysplasia/i.test(c.item))).toBe(true);
  });
});
